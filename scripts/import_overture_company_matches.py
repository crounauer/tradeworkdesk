#!/usr/bin/env python3
"""Prepare private Overture matches for the super-admin enrichment pilot.

Install DuckDB: python3 -m pip install 'duckdb>=1.2,<2'
Dry run: python3 scripts/import_overture_company_matches.py /path/to/uk_plumbers.csv
Import: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... python3 scripts/import_overture_company_matches.py /path/to/uk_plumbers.csv --execute

Apply migrations 0181, 0182 and 0183 first. This scans the official open Places
release remotely; it can transfer substantial data and take a long time. Company
names are matched locally, not sent to Overture. Each completed import is a
separate snapshot. Only completed snapshots are available to the dashboard.
The CSV must be the same company dataset already imported into Supabase.
Results include Overture's provider and licence metadata for review; see
https://docs.overturemaps.org/guides/places/ for the Places data licences.
"""

import argparse
import datetime
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid

from import_companies_house import load_records

SOURCE_URL = "https://docs.overturemaps.org/guides/places/"
BATCH_SIZE = 200
RELEASE_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}\.\d+$")


def latest_release():
    with urllib.request.urlopen("https://stac.overturemaps.org/catalog.json", timeout=30) as response:
        release = json.load(response)["latest"]
    if not isinstance(release, str) or not RELEASE_PATTERN.fullmatch(release):
        raise ValueError("Overture catalog returned an invalid release")
    return release


def uk_place_files(release, bbox=(-9, 49, 2.3, 61)):
    base = f"https://stac.overturemaps.org/{release}/places/place/"
    with urllib.request.urlopen(base + "collection.json", timeout=30) as response:
        collection = json.load(response)
    links = [link["href"] for link in collection["links"] if link.get("rel") == "item"]
    if not links:
        raise ValueError("Overture collection contains no place files")
    files = []
    prefix = f"s3://overturemaps-us-west-2/release/{release}/theme=places/type=place/"
    for link in links:
        if not link.startswith(base) or not re.fullmatch(r"\d{5}/\d{5}\.json", link[len(base):]):
            raise ValueError("Invalid Overture catalog item URL")
        with urllib.request.urlopen(link, timeout=30) as response:
            item = json.load(response)
        bounds = item["bbox"]
        if len(bounds) != 4 or any(not isinstance(value, (int, float)) for value in bounds):
            raise ValueError("Invalid Overture catalog bounding box")
        if bounds[0] <= bbox[2] and bounds[2] >= bbox[0] and bounds[1] <= bbox[3] and bounds[3] >= bbox[1]:
            path = item["assets"]["aws"]["alternate"]["s3"]["href"]
            if not path.startswith(prefix) or "/" in path[len(prefix):] or not path.endswith(".parquet"):
                raise ValueError("Invalid Overture data file path")
            files.append(path)
    if not files:
        raise ValueError("No Overture place files overlap the UK")
    return files


def matches(records, release, dataset_path=None, bbox=(-9, 49, 2.3, 61)):
    import duckdb

    db = duckdb.connect()
    if dataset_path is None:
        db.execute("INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2'")
    db.execute("CREATE TEMP TABLE companies (company_number VARCHAR, name VARCHAR, town VARCHAR, postcode VARCHAR)")
    db.executemany(
        "INSERT INTO companies VALUES (?, ?, ?, ?)",
        [(r["company_number"], r["company_name"], r["registered_town"], r["registered_postcode"]) for r in records],
    )
    # Exact normalized names plus an exact town or postcode are deliberately
    # conservative: a registered address is not proof of a trading location.
    normalize_name = r"regexp_replace(lower(regexp_replace(trim({}), '\s+(limited|ltd|plc)\.?$', '', 'i')), '[^a-z0-9]', '', 'g')"
    normalize_location = r"regexp_replace(lower(coalesce({}, '')), '[^a-z0-9]', '', 'g')"
    path = dataset_path or uk_place_files(release, bbox)
    query = f"""
        WITH companies_normalized AS (
          SELECT *, {normalize_name.format('name')} AS normalized_name,
            {normalize_location.format('town')} AS normalized_town,
            {normalize_location.format('postcode')} AS normalized_postcode
          FROM companies
        ), places AS (
          SELECT id, names.primary AS name, addresses, websites, phones, emails, sources, confidence,
            {normalize_name.format('names.primary')} AS normalized_name
          FROM read_parquet(?, hive_partitioning = 1)
          WHERE bbox.xmin BETWEEN ? AND ? AND bbox.ymin BETWEEN ? AND ?
            AND names.primary IS NOT NULL AND addresses IS NOT NULL
            AND (websites IS NOT NULL OR phones IS NOT NULL OR emails IS NOT NULL)
        )
        SELECT DISTINCT c.company_number, p.id, p.name, p.addresses, p.websites, p.phones, p.emails, p.sources, p.confidence
        FROM places p JOIN companies_normalized c ON p.normalized_name = c.normalized_name
        CROSS JOIN UNNEST(p.addresses) AS a(address)
        WHERE length(c.normalized_name) >= 5
          AND (a.address.country = 'GB' OR a.address.country IS NULL)
          AND ((length(c.normalized_postcode) >= 5 AND c.normalized_postcode = {normalize_location.format('a.address.postcode')})
            OR (length(c.normalized_town) >= 3 AND c.normalized_town = {normalize_location.format('a.address.locality')}))
        ORDER BY c.company_number, p.id
    """
    cursor = db.execute(query, [path, bbox[0], bbox[2], bbox[1], bbox[3]])
    while True:
        rows = cursor.fetchmany(500)
        if not rows:
            break
        for number, place_id, name, addresses, websites, phones, emails, sources, confidence in rows:
            yield number, place_id, {
                "source_id": f"{release}:{place_id}",
                "source_details": {"release": release, "place_id": place_id, "addresses": addresses, "sources": sources, "confidence": confidence},
                "website_url": next((url for url in websites or [] if safe_url(url)), None),
                "search_url": SOURCE_URL,
                "search_title": name,
                "search_description": "Overture Places match; verify the name and address.",
                "contacts": [
                    {"type": kind, "value": value, "source_url": SOURCE_URL}
                    for kind, values in (("phone", phones), ("email", emails))
                    for value in values or []
                    if isinstance(value, str) and value
                ],
                "pages": [],
                "scrape_error": None,
            }


def safe_url(value):
    if not isinstance(value, str):
        return False
    try:
        url = urllib.parse.urlsplit(value)
        return url.scheme in ("http", "https") and bool(url.hostname) and not url.username and not url.password
    except ValueError:
        return False


def request(url, key, path, body, method="POST", prefer=None):
    headers = {"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json"}
    if prefer:
        headers["Prefer"] = prefer
    req = urllib.request.Request(
        url + "/rest/v1/" + path,
        data=json.dumps(body, default=str).encode() if body is not None else None,
        headers=headers,
        method=method,
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        raise RuntimeError(f"Database request failed: HTTP {error.code}: {error.read().decode('utf-8', errors='replace')}") from error
    except urllib.error.URLError as error:
        raise RuntimeError(f"Database request failed: {error.reason}") from error


def supabase_config():
    url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
    parsed = urllib.parse.urlsplit(url)
    if (parsed.scheme != "https" or not parsed.netloc or parsed.path or parsed.query or parsed.fragment
            or parsed.username or parsed.password or not key):
        raise ValueError("Set SUPABASE_URL to the HTTPS project URL and SUPABASE_SERVICE_ROLE_KEY")
    return url, key


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("csv_file")
    parser.add_argument("--release", help="Pin an Overture release, e.g. 2026-11-18.0 (default: latest)")
    parser.add_argument("--execute", action="store_true", help="Import the results into the configured Supabase project")
    args = parser.parse_args()
    try:
        records = load_records(args.csv_file)
        release = args.release or latest_release()
        if not RELEASE_PATTERN.fullmatch(release):
            raise ValueError("Invalid Overture release")
        if args.execute:
            url, key = supabase_config()
        print(f"Matching {len(records)} companies against Overture release {release}. This can take a long time.", flush=True)
        # Complete the remote scan before creating a snapshot, so a failed scan
        # cannot expose a partial import as ready.
        found = list(matches(records, release))
        print(f"Found {len(found)} possible matches for {len({row[0] for row in found})} companies.", flush=True)
        if not args.execute:
            print("Dry run only; no database changes made.")
            return
        snapshot = str(uuid.uuid4())
        request(url, key, "overture_company_imports", {"id": snapshot, "release": release}, prefer="return=representation")
        for start in range(0, len(found), BATCH_SIZE):
            batch = [{"import_id": snapshot, "company_number": number, "place_id": place_id, "candidate": candidate}
                     for number, place_id, candidate in found[start:start + BATCH_SIZE]]
            result = request(url, key, "overture_company_matches", batch, prefer="return=representation")
            if not isinstance(result, list) or len(result) != len(batch):
                raise RuntimeError("Unexpected import response; snapshot remains incomplete")
            print(f"Imported {start + len(batch)}/{len(found)} matches", flush=True)
        result = request(url, key, f"overture_company_imports?id=eq.{snapshot}&status=eq.loading",
                         {"status": "completed", "completed_at": datetime.datetime.now(datetime.timezone.utc).isoformat()},
                         method="PATCH", prefer="return=representation")
        if not isinstance(result, list) or len(result) != 1:
            raise RuntimeError("Could not complete the snapshot")
        print("Snapshot complete. Start an Overture pilot from the super-admin dashboard.")
    except (ImportError, OSError, ValueError, RuntimeError, KeyError) as error:
        print(f"Error: {error}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
