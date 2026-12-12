#!/usr/bin/env python3
"""Import Companies House CSV records into a private Supabase table.

Dry run: python3 scripts/import_companies_house.py /path/to/uk_plumbers.csv
Import:  SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... python3 scripts/import_companies_house.py /path/to/uk_plumbers.csv --execute

The migration must be applied first. Imports upsert by company number; they do
not delete records absent from a later file. A failed import can be rerun.
"""

import argparse
import csv
import datetime
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request


FIELD_MAP = {
    "company_name": "CompanyName",
    "company_status": "CompanyStatus",
    "registered_address_line1": "RegAddress.AddressLine1",
    "registered_address_line2": "RegAddress.AddressLine2",
    "registered_town": "RegAddress.PostTown",
    "registered_county": "RegAddress.County",
    "registered_country": "RegAddress.Country",
    "registered_postcode": "RegAddress.PostCode",
}
BATCH_SIZE = 250


def load_records(path):
    records = []
    seen = set()
    imported_at = datetime.datetime.now(datetime.timezone.utc).isoformat()
    with open(path, encoding="utf-8-sig", newline="") as file:
        reader = csv.DictReader(file, restkey=None, restval=None, strict=True)
        headers = reader.fieldnames
        required = {"CompanyNumber", *FIELD_MAP.values()}
        if not headers or len(headers) != len(set(headers)):
            raise ValueError("CSV headers are missing or duplicated")
        missing = required - set(headers)
        if missing:
            raise ValueError(f"CSV is missing required columns: {', '.join(sorted(missing))}")
        for row in reader:
            if None in row or any(value is None for value in row.values()):
                raise ValueError(f"Malformed CSV record ending at line {reader.line_num}")
            number = row["CompanyNumber"].strip().upper()
            name = row["CompanyName"].strip()
            status = row["CompanyStatus"].strip()
            if not number or not name or not status:
                raise ValueError(f"Missing company number, name or status at line {reader.line_num}")
            if number in seen:
                raise ValueError(f"Duplicate company number {number} at line {reader.line_num}")
            seen.add(number)
            record = {key: row[source].strip() or None for key, source in FIELD_MAP.items()}
            record.update(
                company_number=number,
                source_data=row,
                imported_at=imported_at,
            )
            records.append(record)
    if not records:
        raise ValueError("CSV has no records")
    return records


def import_records(records, url, key):
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme != "https" or not parsed.netloc or parsed.path not in ("", "/") or parsed.query or parsed.fragment:
        raise ValueError("SUPABASE_URL must be an HTTPS project URL without a path")
    endpoint = url.rstrip("/") + "/rest/v1/companies_house_businesses?on_conflict=company_number&select=company_number"
    for start in range(0, len(records), BATCH_SIZE):
        batch = records[start:start + BATCH_SIZE]
        request = urllib.request.Request(
            endpoint,
            data=json.dumps(batch, ensure_ascii=False).encode("utf-8"),
            headers={
                "apikey": key,
                "Authorization": f"Bearer {key}",
                "Content-Type": "application/json",
                "Prefer": "resolution=merge-duplicates,return=representation",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                returned = json.load(response)
        except urllib.error.HTTPError as error:
            detail = error.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"Import failed at record {start + 1}: HTTP {error.code}: {detail}") from error
        except urllib.error.URLError as error:
            raise RuntimeError(f"Import failed at record {start + 1}: {error.reason}") from error
        expected = {record["company_number"] for record in batch}
        if (
            not isinstance(returned, list)
            or len(returned) != len(batch)
            or any(not isinstance(row, dict) for row in returned)
            or {row.get("company_number") for row in returned} != expected
        ):
            raise RuntimeError(f"Unexpected import response for batch starting at record {start + 1}; rerun to retry")
        print(f"Imported {start + len(batch)}/{len(records)}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("csv_file")
    parser.add_argument("--execute", action="store_true", help="Write to the Supabase project in the environment")
    args = parser.parse_args()
    try:
        records = load_records(args.csv_file)
        print(f"Validated {len(records)} unique companies.", flush=True)
        if not args.execute:
            print("Dry run only; no database changes made.")
            return
        url = os.environ.get("SUPABASE_URL")
        key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
        if not url or not key:
            raise ValueError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set")
        import_records(records, url, key)
        print("Import complete.")
    except (OSError, UnicodeError, csv.Error, ValueError, RuntimeError) as error:
        print(f"Error: {error}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
