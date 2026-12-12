-- Private source records for a future public directory. These are not tenants.
CREATE TABLE IF NOT EXISTS companies_house_businesses (
  company_number TEXT PRIMARY KEY,
  company_name TEXT NOT NULL,
  company_status TEXT NOT NULL,
  registered_address_line1 TEXT,
  registered_address_line2 TEXT,
  registered_town TEXT,
  registered_county TEXT,
  registered_country TEXT,
  registered_postcode TEXT,
  source_data JSONB NOT NULL,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE companies_house_businesses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE companies_house_businesses FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE companies_house_businesses TO service_role;
