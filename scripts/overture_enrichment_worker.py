#!/usr/bin/env python3
"""Run the local worker that handles dashboard-requested Overture extracts.

Apply migrations 0181-0184 and deploy the API and dashboard first. To install
the dependency in a local virtual environment:

    python3 -m venv ~/.local/share/tradeworkdesk/overture-worker
    ~/.local/share/tradeworkdesk/overture-worker/bin/pip install 'duckdb>=1.2,<2'

Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY securely in this process's
environment (never share the key in chat), then run:

    ~/.local/share/tradeworkdesk/overture-worker/bin/python scripts/overture_enrichment_worker.py

Leave it running on your computer. It polls for super-admin requests and reads
company names from the private database; only public Overture files are fetched
from Overture. An interrupted scan restarts after its five-minute lease expires.
Stopping the worker does not publish or approve any suggestions.
"""

import sys
import threading
import time
import urllib.parse

from import_overture_company_matches import BATCH_SIZE, latest_release, matches, request, supabase_config

POLL_SECONDS = 20


def rpc(url, key, name, payload):
    return request(url, key, "rpc/" + name, payload)


def load_companies(url, key):
    records = []
    seen = set()
    last_number = None
    while True:
        params = {
            "select": "company_number,company_name,registered_town,registered_postcode",
            "order": "company_number.asc",
            "limit": "500",
        }
        if last_number is not None:
            params["company_number"] = "gt." + last_number
        rows = request(url, key, "companies_house_businesses?" + urllib.parse.urlencode(params), None, method="GET")
        if not isinstance(rows, list):
            raise RuntimeError("Unexpected Companies House response")
        if not rows:
            if not records:
                raise RuntimeError("No Companies House records found")
            return records
        for row in rows:
            if (not isinstance(row, dict) or not isinstance(row.get("company_number"), str)
                    or not row["company_number"] or not isinstance(row.get("company_name"), str)
                    or not row["company_name"] or row["company_number"] in seen
                    or any(row.get(field) is not None and not isinstance(row[field], str)
                           for field in ("registered_town", "registered_postcode"))):
                raise RuntimeError("Invalid or unordered Companies House response")
            last_number = row["company_number"]
            seen.add(last_number)
            records.append(row)


class Lease:
    def __init__(self, url, key, job_id, token):
        self.url = url
        self.key = key
        self.job_id = job_id
        self.token = token
        self.progress = "Loading companies"
        self.count = 0
        self.error = None
        self.lock = threading.Lock()
        self.stop = threading.Event()
        self.thread = threading.Thread(target=self._heartbeat, daemon=True)

    def pulse(self):
        with self.lock:
            progress, count = self.progress, self.count
        result = rpc(self.url, self.key, "pulse_overture_worker", {
            "p_job_id": self.job_id, "p_token": self.token,
            "p_progress": progress, "p_matches_count": count,
        })
        if result is not True:
            raise RuntimeError("Extraction lease expired")

    def _heartbeat(self):
        while not self.stop.wait(POLL_SECONDS):
            try:
                self.pulse()
            except (OSError, ValueError, RuntimeError) as error:
                with self.lock:
                    self.error = str(error)
                print(f"Worker heartbeat failed: {error}", file=sys.stderr, flush=True)
                return

    def update(self, progress, count):
        with self.lock:
            self.progress, self.count = progress, count
            error = self.error
        if error:
            raise RuntimeError(f"Worker heartbeat failed: {error}")

    def start(self):
        self.pulse()
        self.thread.start()

    def close(self):
        self.stop.set()
        if self.thread.is_alive():
            self.thread.join()


def process_job(url, key, job):
    job_id, token = job["job_id"], job["token"]
    lease = Lease(url, key, job_id, token)
    count = 0
    try:
        lease.start()
        records = load_companies(url, key)
        release = latest_release()
        snapshot = rpc(url, key, "begin_overture_extraction_import", {
            "p_job_id": job_id, "p_token": token, "p_release": release,
        })
        if not isinstance(snapshot, str):
            raise RuntimeError("Could not start Overture snapshot")
        lease.update("Scanning official Overture data", count)
        batch = []
        for number, place_id, candidate in matches(records, release):
            lease.update("Importing possible matches", count)
            batch.append({"import_id": snapshot, "company_number": number, "place_id": place_id, "candidate": candidate})
            if len(batch) == BATCH_SIZE:
                result = request(url, key, "overture_company_matches", batch, prefer="return=representation")
                if not isinstance(result, list) or len(result) != len(batch):
                    raise RuntimeError("Unexpected Overture import response")
                count += len(batch)
                batch = []
        if batch:
            lease.update("Importing possible matches", count)
            result = request(url, key, "overture_company_matches", batch, prefer="return=representation")
            if not isinstance(result, list) or len(result) != len(batch):
                raise RuntimeError("Unexpected Overture import response")
            count += len(batch)
        lease.update("Completing snapshot", count)
        lease.close()
        lease.pulse()
        result = rpc(url, key, "finish_overture_extraction", {
            "p_job_id": job_id, "p_token": token, "p_error": None, "p_matches_count": count,
        })
        if result is not True:
            raise RuntimeError("Extraction lease expired before completion")
        print(f"Overture snapshot complete: {count} possible matches.", flush=True)
    except Exception as error:
        # A worker boundary must record failures, including errors raised by DuckDB.
        print(f"Overture extraction failed: {error}", file=sys.stderr, flush=True)
        try:
            result = rpc(url, key, "finish_overture_extraction", {
                "p_job_id": job_id, "p_token": token, "p_error": str(error)[:1000], "p_matches_count": count,
            })
            if result is not True:
                print("Could not mark extraction failed: lease expired; it can be retried.", file=sys.stderr, flush=True)
        except (OSError, ValueError, RuntimeError) as report_error:
            print(f"Could not report extraction failure: {report_error}", file=sys.stderr, flush=True)
    finally:
        lease.close()


def main():
    try:
        import duckdb  # noqa: F401
        url, key = supabase_config()
    except (ImportError, ValueError) as error:
        print(f"Worker configuration error: {error}", file=sys.stderr)
        sys.exit(1)
    print("Overture local worker running; waiting for dashboard requests.", flush=True)
    while True:
        try:
            rpc(url, key, "pulse_overture_worker", {
                "p_job_id": None, "p_token": None, "p_progress": None, "p_matches_count": None,
            })
            jobs = rpc(url, key, "claim_overture_extraction", {})
            if not isinstance(jobs, list) or len(jobs) > 1:
                raise RuntimeError("Unexpected extraction claim response")
            if jobs:
                job = jobs[0]
                if not isinstance(job, dict) or not isinstance(job.get("job_id"), str) or not isinstance(job.get("token"), str):
                    raise RuntimeError("Invalid extraction claim")
                process_job(url, key, job)
                continue
        except (OSError, ValueError, RuntimeError) as error:
            print(f"Worker polling failed: {error}", file=sys.stderr, flush=True)
        time.sleep(POLL_SECONDS)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nWorker stopped; interrupted jobs can be retried after their lease expires.")
