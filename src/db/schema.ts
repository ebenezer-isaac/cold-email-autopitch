/** SQLite schema — run on first startup */
export const SCHEMA = `
  -- Startup leads from all sources
  CREATE TABLE IF NOT EXISTS leads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_name TEXT NOT NULL COLLATE NOCASE,
    website TEXT,
    one_liner TEXT DEFAULT '',
    industry TEXT DEFAULT '',
    funding_info TEXT DEFAULT '',
    source TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'scraped',
    team_size INTEGER,
    meta TEXT DEFAULT '{}',
    created_at INTEGER DEFAULT (unixepoch()),
    updated_at INTEGER DEFAULT (unixepoch()),
    UNIQUE(company_name COLLATE NOCASE, source)
  );

  -- Contacts found via enrichment
  CREATE TABLE IF NOT EXISTS contacts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_id INTEGER NOT NULL REFERENCES leads(id),
    full_name TEXT NOT NULL,
    email TEXT,
    title TEXT,
    linkedin_url TEXT,
    contact_source_id TEXT,
    email_status TEXT DEFAULT 'unknown',
    enriched_at INTEGER DEFAULT (unixepoch()),
    UNIQUE(lead_id)
  );

  -- Outreach emails (generated + drafted)
  CREATE TABLE IF NOT EXISTS outreach (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    contact_id INTEGER NOT NULL REFERENCES contacts(id),
    lead_id INTEGER NOT NULL REFERENCES leads(id),
    subject TEXT,
    body TEXT,
    llmc_job_id TEXT,
    llmc_generation_id TEXT,
    status TEXT NOT NULL DEFAULT 'generated',
    credits_used REAL DEFAULT 0,
    generate_duration_ms INTEGER DEFAULT 0,
    sent_at INTEGER,
    replied_at INTEGER
  );

  -- Credit usage log
  CREATE TABLE IF NOT EXISTS credit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    operation TEXT NOT NULL,
    credits_used INTEGER NOT NULL,
    leads_processed INTEGER DEFAULT 0,
    timestamp INTEGER DEFAULT (unixepoch())
  );

  -- Pipeline run history
  CREATE TABLE IF NOT EXISTS runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    stage TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'running',
    processed INTEGER DEFAULT 0,
    succeeded INTEGER DEFAULT 0,
    failed INTEGER DEFAULT 0,
    credits_used REAL DEFAULT 0,
    duration_ms INTEGER DEFAULT 0,
    error TEXT,
    started_at INTEGER DEFAULT (unixepoch()),
    finished_at INTEGER
  );

  -- Per-lead cost and analytics tracking
  CREATE TABLE IF NOT EXISTS lead_analytics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_id INTEGER NOT NULL REFERENCES leads(id),
    stage TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT,
    input_tokens INTEGER DEFAULT 0,
    output_tokens INTEGER DEFAULT 0,
    thinking_tokens INTEGER DEFAULT 0,
    total_tokens INTEGER DEFAULT 0,
    cost_usd REAL DEFAULT 0,
    duration_ms INTEGER DEFAULT 0,
    grounded INTEGER DEFAULT 0,
    metadata TEXT DEFAULT '{}',
    created_at INTEGER DEFAULT (unixepoch())
  );

  -- Indexes for status-based pipeline queries
  CREATE INDEX IF NOT EXISTS idx_analytics_lead ON lead_analytics(lead_id);
  CREATE INDEX IF NOT EXISTS idx_analytics_stage ON lead_analytics(stage);
  CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status);
  CREATE INDEX IF NOT EXISTS idx_leads_source ON leads(source);
  CREATE INDEX IF NOT EXISTS idx_contacts_lead ON contacts(lead_id);
  CREATE INDEX IF NOT EXISTS idx_contacts_email ON contacts(email);
  CREATE INDEX IF NOT EXISTS idx_outreach_contact ON outreach(contact_id);
  CREATE INDEX IF NOT EXISTS idx_outreach_status ON outreach(status);
  CREATE INDEX IF NOT EXISTS idx_credit_log_ts ON credit_log(timestamp);
`;
