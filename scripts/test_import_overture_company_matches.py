import os
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import duckdb

from import_overture_company_matches import matches, safe_url
import overture_enrichment_worker as worker


class OvertureMatchesTest(unittest.TestCase):
    def test_exact_name_and_location_are_required_and_contact_only_is_preserved(self):
        with tempfile.TemporaryDirectory() as directory:
            path = os.path.join(directory, "places.parquet")
            db = duckdb.connect()
            db.execute("""
                CREATE TABLE places AS
                SELECT 'place-1' AS id, {'primary': 'Acme Plumbing'} AS names,
                  [{'freeform': '1 Example Road', 'locality': 'London', 'postcode': 'SW1A 1AA', 'country': 'GB'}] AS addresses,
                  NULL::VARCHAR[] AS websites, ['+44123456789'] AS phones, NULL::VARCHAR[] AS emails,
                  [{'dataset': 'meta', 'license': 'CDLA-Permissive-2.0'}] AS sources, 0.9 AS confidence,
                  {'xmin': -0.1, 'ymin': 51.5} AS bbox
            """)
            db.execute("COPY places TO ? (FORMAT PARQUET)", [path])
            records = [
                {"company_number": "1", "company_name": "Acme Plumbing Ltd", "registered_town": "London", "registered_postcode": None},
                {"company_number": "2", "company_name": "Acme Plumbing Limited", "registered_town": "Bristol", "registered_postcode": "SW1A1AA"},
                {"company_number": "3", "company_name": "Acme Plumbing Ltd", "registered_town": "Bristol", "registered_postcode": None},
                {"company_number": "4", "company_name": "Another Plumbing Ltd", "registered_town": "London", "registered_postcode": None},
            ]
            found = list(matches(records, "2026-11-18.0", path))
        self.assertEqual([row[0] for row in found], ["1", "2"])
        candidate = found[0][2]
        self.assertIsNone(candidate["website_url"])
        self.assertEqual(candidate["contacts"][0]["value"], "+44123456789")
        self.assertEqual(candidate["source_id"], "2026-11-18.0:place-1")
        self.assertEqual(candidate["source_details"]["sources"][0]["dataset"], "meta")

    def test_website_url_rejects_non_http_and_userinfo(self):
        self.assertTrue(safe_url("https://example.com/"))
        self.assertFalse(safe_url("javascript:alert(1)"))
        self.assertFalse(safe_url("https://user@example.com/"))

    def test_worker_loads_all_pages_even_when_server_truncates(self):
        rows = [
            [{"company_number": "001", "company_name": "First", "registered_town": None, "registered_postcode": None}],
            [{"company_number": "002", "company_name": "Second", "registered_town": "London", "registered_postcode": None}],
            [],
        ]
        paths = []
        def fake_request(_url, _key, path, _body, **_kwargs):
            paths.append(path)
            return rows.pop(0)
        with patch.object(worker, "request", side_effect=fake_request):
            records = worker.load_companies("https://example.test", "key")
        self.assertEqual([row["company_number"] for row in records], ["001", "002"])
        self.assertEqual(parse_qs(urlsplit(paths[1]).query)["company_number"], ["gt.001"])
        self.assertEqual(parse_qs(urlsplit(paths[2]).query)["company_number"], ["gt.002"])

    def test_worker_finishes_snapshot_only_after_successful_import(self):
        calls = []
        def fake_rpc(_url, _key, name, payload):
            calls.append((name, payload))
            return "snapshot" if name == "begin_overture_extraction_import" else True
        job = {"job_id": "job", "token": "token"}
        candidate = {"source_id": "release:place"}
        with patch.object(worker, "Lease") as lease, \
             patch.object(worker, "load_companies", return_value=[{"company_number": "001"}]), \
             patch.object(worker, "latest_release", return_value="2026-11-18.0"), \
             patch.object(worker, "matches", return_value=iter([("001", "place", candidate)])), \
             patch.object(worker, "rpc", side_effect=fake_rpc), \
             patch.object(worker, "request", side_effect=lambda _u, _k, _path, batch, **_kw: batch):
            worker.process_job("https://example.test", "key", job)
        self.assertEqual([name for name, _ in calls], ["begin_overture_extraction_import", "finish_overture_extraction"])
        self.assertEqual(calls[-1][1]["p_matches_count"], 1)
        self.assertIsNone(calls[-1][1]["p_error"])
        lease.return_value.pulse.assert_called_once()

    def test_worker_reports_scan_failure(self):
        calls = []
        def fake_rpc(_url, _key, name, payload):
            calls.append((name, payload))
            return "snapshot" if name == "begin_overture_extraction_import" else True
        with patch.object(worker, "Lease"), \
             patch.object(worker, "load_companies", return_value=[{"company_number": "001"}]), \
             patch.object(worker, "latest_release", return_value="2026-11-18.0"), \
             patch.object(worker, "matches", side_effect=RuntimeError("Data unavailable")), \
             patch.object(worker, "rpc", side_effect=fake_rpc):
            worker.process_job("https://example.test", "key", {"job_id": "job", "token": "token"})
        self.assertEqual(calls[-1][0], "finish_overture_extraction")
        self.assertEqual(calls[-1][1]["p_error"], "Data unavailable")


if __name__ == "__main__":
    unittest.main()
