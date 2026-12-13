/**
 * PostgreSQL schema for AutoLedger Sales Reconciliation Demo on Supabase.
 * Uses standard Postgres types and explicit indexes; UUIDs are generated in Node
 * so no Postgres extension privileges are required.
 */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,
  username VARCHAR(100) UNIQUE NOT NULL,
  hashed_password VARCHAR(255) NOT NULL,
  role VARCHAR(50) NOT NULL DEFAULT 'branch_user',
  full_name VARCHAR(100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS demo_sales_invoices (
  id BIGSERIAL PRIMARY KEY,
  sbu VARCHAR(50) NOT NULL,
  date DATE NOT NULL,
  invoice_id VARCHAR(100) NOT NULL,
  total_amount NUMERIC(15, 2) NOT NULL,
  manager_name VARCHAR(100)
);
CREATE INDEX IF NOT EXISTS idx_demo_sales_invoices_sbu_date
  ON demo_sales_invoices (sbu, date);

CREATE TABLE IF NOT EXISTS sales_reconciliation_sessions (
  id UUID PRIMARY KEY,
  date VARCHAR(80) UNIQUE NOT NULL,
  session_data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS reconciliation_slips (
  slip_id VARCHAR(100) PRIMARY KEY,
  reference_no VARCHAR(255),
  amount NUMERIC(15, 2),
  extracted_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_reconciliation_slips_created_at
  ON reconciliation_slips (created_at DESC);

CREATE TABLE IF NOT EXISTS system_settings (
  key VARCHAR(100) PRIMARY KEY,
  value BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS handwriting_review_queue (
  id BIGSERIAL PRIMARY KEY,
  queue_id VARCHAR(50) UNIQUE NOT NULL,
  slip_id VARCHAR(100) NOT NULL,
  filename VARCHAR(255) NOT NULL,
  file_path VARCHAR(500),
  file_url VARCHAR(500),
  file_hash VARCHAR(64),
  extracted_data JSONB,
  payment_method VARCHAR(50) NOT NULL,
  sbu VARCHAR(100) NOT NULL,
  session_date VARCHAR(20) NOT NULL,
  suspected_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ,
  reviewed_by VARCHAR(100)
);
CREATE INDEX IF NOT EXISTS idx_handwriting_queue_status_created
  ON handwriting_review_queue (status, created_at DESC);

CREATE TABLE IF NOT EXISTS cancel_mismatch_queue (
  id BIGSERIAL PRIMARY KEY,
  queue_id VARCHAR(50) UNIQUE NOT NULL,
  session_date VARCHAR(20) NOT NULL,
  sbu VARCHAR(100) NOT NULL,
  branch VARCHAR(50),
  invoice_id VARCHAR(100) NOT NULL,
  mismatch_note TEXT NOT NULL,
  uploaded_slips JSONB NOT NULL DEFAULT '[]'::jsonb,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ,
  reviewed_by VARCHAR(100)
);
CREATE INDEX IF NOT EXISTS idx_cancel_mismatch_lookup
  ON cancel_mismatch_queue (session_date, sbu, status);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  correlation_id VARCHAR(100),
  user_id VARCHAR(100),
  ip_address VARCHAR(100),
  user_agent TEXT,
  event_category VARCHAR(100),
  event_action VARCHAR(255),
  action_status VARCHAR(50),
  resource_accessed VARCHAR(500),
  payload JSONB
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_timestamp ON audit_logs (timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_user_id ON audit_logs (user_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_category ON audit_logs (event_category);

CREATE TABLE IF NOT EXISTS demo_files (
  path TEXT PRIMARY KEY,
  content_type VARCHAR(120) NOT NULL,
  data BYTEA NOT NULL,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_demo_files_expires_at
  ON demo_files (expires_at) WHERE expires_at IS NOT NULL;
`;
