import 'dotenv/config';
import { readFileSync, existsSync } from 'node:fs';
import { parse as parseYaml } from 'yaml';

function required(key: string): string {
  const val = process.env[key];
  if (!val) throw new Error(`Missing required env var: ${key}`);
  return val;
}

function optional(key: string, fallback: string): string {
  return process.env[key] ?? fallback;
}

/** Load config.yml if it exists, otherwise use defaults */
function loadYamlConfig(): Record<string, unknown> {
  const configPath = './config.yml';
  if (!existsSync(configPath)) return {};
  try {
    return parseYaml(readFileSync(configPath, 'utf-8')) || {};
  } catch (err) {
    console.error(`Error parsing config.yml: ${(err as Error).message}`);
    console.error('Fix the YAML syntax or delete config.yml to use defaults.');
    process.exit(1);
  }
}

const yaml = loadYamlConfig() as Record<string, Record<string, unknown>>;

export const config = {
  // API keys
  llmcApiKey: required('LLMC_API_KEY'),
  geminiApiKey: optional('GEMINI_API_KEY', ''),

  // LLM Conveyors
  userCompanyContext: optional('USER_COMPANY_CONTEXT', ''),
  llmcTier: optional('LLMC_TIER', 'free'),

  // IMAP (business email drafts)
  imapHost: optional('IMAP_HOST', 'imap.hostinger.com'),
  imapPort: Number(optional('IMAP_PORT', '993')),
  imapUser: optional('IMAP_USER', ''),
  imapPassword: optional('IMAP_PASSWORD', ''),

  // Email
  fromEmail: optional('FROM_EMAIL', ''),
  fromName: optional('FROM_NAME', ''),

  // Database
  dbPath: optional('DB_PATH', './pipeline.db'),

  // YAML config sections (with defaults)
  sources: yaml.sources ?? {},
  generation: yaml.generation ?? {},
  sending: yaml.sending ?? {},
} as const;
