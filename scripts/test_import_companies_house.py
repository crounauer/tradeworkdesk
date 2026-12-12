import csv
import io
import json
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import patch

from import_companies_house import FIELD_MAP, import_records, load_records


class CompaniesHouseImportTest(unittest.TestCase):
    def write_csv(self, rows):
        file = tempfile.NamedTemporaryFile(mode="w", encoding="utf-8-sig", newline="", delete=False)
        self.addCleanup(Path(file.name).unlink)
        with file:
            writer = csv.DictWriter(file, fieldnames=["CompanyNumber", *FIELD_MAP.values()])
            writer.writeheader()
            writer.writerows(rows)
        return file.name

    def test_load_preserves_numbers_and_quoted_names(self):
        path = self.write_csv([{
            "CompanyNumber": "00123456",
            "CompanyName": 'Plumbing, "Heating" Ltd',
            "CompanyStatus": "Active",
        }])
        record = load_records(path)[0]
        self.assertEqual(record["company_number"], "00123456")
        self.assertEqual(record["company_name"], 'Plumbing, "Heating" Ltd')
        self.assertEqual(record["source_data"]["CompanyNumber"], "00123456")
        self.assertIsNone(record["registered_town"])

    def test_duplicate_numbers_fail_before_import(self):
        path = self.write_csv([
            {"CompanyNumber": "sc123456", "CompanyName": "First", "CompanyStatus": "Active"},
            {"CompanyNumber": "SC123456", "CompanyName": "Second", "CompanyStatus": "Active"},
        ])
        with self.assertRaisesRegex(ValueError, "Duplicate company number"):
            load_records(path)

    def test_upsert_and_response_verification(self):
        records = [{"company_number": "00123456"}]
        with patch("import_companies_house.urllib.request.urlopen", return_value=io.BytesIO(
            b'[{"company_number":"00123456"}]'
        )) as send:
            import_records(records, "https://example.supabase.co", "service-key")
        request = send.call_args.args[0]
        self.assertIn("on_conflict=company_number", request.full_url)
        self.assertIn("resolution=merge-duplicates", request.get_header("Prefer"))
        self.assertEqual(json.loads(request.data), records)
        with patch("import_companies_house.urllib.request.urlopen", return_value=io.BytesIO(b"[]")):
            with self.assertRaisesRegex(RuntimeError, "Unexpected import response"):
                import_records(records, "https://example.supabase.co", "service-key")

    def test_http_failure_is_reported(self):
        error = urllib.error.HTTPError("https://example.supabase.co", 404, "Not Found", {}, io.BytesIO(b"missing table"))
        with patch("import_companies_house.urllib.request.urlopen", side_effect=error):
            with self.assertRaisesRegex(RuntimeError, "HTTP 404: missing table"):
                import_records([{"company_number": "00123456"}], "https://example.supabase.co", "service-key")


if __name__ == "__main__":
    unittest.main()
