# AutoPitch

**The open-source cold email pipeline that replaces your $99/mo outreach stack.**

Scrape startup leads. Verify with Gemini. Generate deeply personalized emails with [LLM Conveyors](https://llmconveyors.com). Save as drafts. Automate with n8n.

```
docker compose up -d
# Open http://localhost:3939/dashboard
```

## Why this exists

Cold email tools like [Instantly ($97/mo)](https://instantly.ai/blog/instantly-vs-smartlead-lemlist-2026/), [Lemlist ($69/mo)](https://lagrowthmachine.com/lemlist-vs-smartlead/), and [Smartlead ($39/mo)](https://sparkle.io/blog/lemlist-vs-smartlead/) charge monthly subscriptions for templated mail-merge with `{firstName}` variables. They don't actually research your prospects.

[n8n outreach templates](https://n8n.io/workflows/6098-generate-personalized-cold-outreach-emails-with-apify-openai-and-google-sheets/) get you closer but require you to stitch together 5-6 separate tools (Apify for scraping, Hunter for emails, OpenAI for writing, Google Sheets as a database) and manually manage the data flow between them.

**AutoPitch is different.** One API call to [LLM Conveyors](https://llmconveyors.com) does what those tools need 6 steps for:

| What | Traditional stack | AutoPitch |
|------|-------------------|-------------|
| Lead scraping | Apify ($49/mo) + manual setup | Built-in: YC, HN, TechCrunch APIs (free) |
| Company research | Manual or Clay ($149/mo) | LLM Conveyors scrapes their website automatically |
| Contact enrichment | Apollo ($49/mo) or Hunter ($49/mo) | LLM Conveyors finds decision-makers + verified emails |
| Person research | Manual LinkedIn stalking | LLM Conveyors researches LinkedIn, news, background |
| Email writing | GPT-4 + custom prompts | LLM Conveyors writes the email using all the research |
| Email delivery | Instantly ($97/mo) | IMAP drafts (free, any provider) |
| **Monthly cost** | **$393/mo minimum** | **$0.04 per email, pay-as-you-go** |

100 emails/month on traditional tools: ~$393. On AutoPitch: **$4**.

## How it works

```
Scrape → Verify → Generate → Draft
  |         |         |         |
  |         |         |         +-- IMAP draft in your business email
  |         |         +-- LLM Conveyors: research + enrich + write email
  |         +-- Gemini: verify company exists, find website, classify
  +-- YC API, HN Algolia, TechCrunch RSS (all free, no scraping)
```

Every stage is **crash-safe and resumable**. Stop at any point, rerun picks up exactly where it left off. No duplicate API calls, no wasted credits.

## Quick start

### 1. Get API keys (2 minutes)

| Key | Where | Free tier |
|-----|-------|-----------|
| **LLM Conveyors** | [llmconveyors.com](https://llmconveyors.com) > Settings > API Keys | 250 credits on signup (~8 emails) |
| **Gemini** | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) | 500 requests/day |

### 2. Run it

```bash
git clone https://github.com/llmconveyors/cold-email-autopitch.git
cd cold-email-autopitch
docker compose up -d
```

Open **http://localhost:3939/dashboard**. First time? A setup modal walks you through adding your API keys.

### 3. Or run without Docker

```bash
cp .env.example .env    # Fill in your API keys
pnpm install
pnpm pipeline           # Run the full pipeline
pnpm pipeline:dry       # Preview without API calls
```

## Dashboard

The built-in dashboard at `localhost:3939/dashboard` gives you full control:

- **Import leads** -- drag-and-drop a `.txt` or `.csv` file
- **Pipeline controls** -- run any stage individually or the full pipeline
- **Lead table** -- every lead with status, contact info, email preview, and action buttons
- **Per-lead actions** -- verify, generate, draft, skip, or reverify individual leads
- **Cost analytics** -- per-lead token counts, costs, and provider breakdown
- **Run history** -- processing stats for every execution
- **First-run setup** -- guided modal if API keys aren't configured

## Pipeline stages

### 1. Scrape
Collects leads from free, structured APIs (no browser scraping):
- **YC** -- [yc-oss.github.io/api](https://yc-oss.github.io/api) (daily-updated JSON)
- **Hacker News** -- Algolia API ("Show HN" + "Launch HN" posts)
- **TechCrunch** -- RSS feed for funding announcements
- **Manual import** -- upload your own company list

### 2. Verify (Gemini + Google Search)
Every lead is verified with Gemini Flash using Google Search grounding:
- Is this a real, active company with a product?
- Find/validate the website URL
- Extract one-liner and industry classification
- Filter out open-source projects, blog posts, dead companies

Cost: ~$0.0002/lead

### 3. Generate (LLM Conveyors)
This is where AutoPitch shines. **One API call** to [LLM Conveyors B2B Sales Agent](https://llmconveyors.com) does what 5 separate tools do:

1. **Deep company research** -- scrapes their website, understands their product
2. **Contact enrichment** -- finds decision-makers (CEO, CTO, founder) with verified emails
3. **Person research** -- LinkedIn background, recent news, career history
4. **Personalized email** -- writes a cold email that references specific details about the person and company

No templates. No `{firstName}` variables. Every email is unique because it's based on real research.

Cost: ~$0.03-0.04/email. Duration: 5-10 min per lead (deep research takes time).

### 4. Draft (IMAP)
Saves emails as drafts in your business inbox. Review, edit, and send at your pace. Works with any email provider (Gmail, Outlook, Hostinger, etc.).

## n8n integration

For scheduled automation, import the visual workflow:

```bash
docker compose up -d    # Starts pipeline-api + n8n
```

1. Open **http://localhost:5678** (n8n)
2. Import `n8n/workflows/master-pipeline.json`
3. Configure via the Config node (source, batch size, dry-run mode)
4. Execute manually or set a cron schedule

The workflow uses HTTP nodes that call the pipeline API -- no custom code required inside n8n.

## CLI

```bash
pnpm scrape                          # Scrape all sources
pnpm scrape -- --source yc           # YC only
pnpm verify                          # Verify with Gemini
pnpm generate                        # Generate emails
pnpm draft                           # Create IMAP drafts
pnpm pipeline                        # Full pipeline
pnpm pipeline:dry                    # Preview mode
pnpm report                          # Show stats
```

## Configuration

### Required environment variables

| Variable | Description |
|----------|-------------|
| `LLMC_API_KEY` | [LLM Conveyors](https://llmconveyors.com) API key |
| `GEMINI_API_KEY` | [Google Gemini](https://aistudio.google.com/apikey) API key |

### Optional (for email drafts)

| Variable | Description |
|----------|-------------|
| `IMAP_HOST` | IMAP server (e.g., `imap.gmail.com`) |
| `IMAP_PORT` | IMAP port (default: `993`) |
| `IMAP_USER` | Email address |
| `IMAP_PASSWORD` | Email password or app password |
| `FROM_EMAIL` | Sender email address |
| `FROM_NAME` | Sender display name |
| `USER_COMPANY_CONTEXT` | Your company description for personalization |

## Cost breakdown

| Stage | Cost per lead | Notes |
|-------|---------------|-------|
| Scrape | Free | Public APIs |
| Verify | ~$0.0002 | Gemini Flash |
| Generate | ~$0.04 | Research + enrich + email |
| Draft | Free | IMAP |
| **Total** | **~$0.04** | **Per fully personalized email** |

At scale: **1,000 personalized emails = ~$40**. Compare that to $393/mo for Instantly + Apollo + Clay.

## Tech stack

| Component | Technology |
|-----------|-----------|
| Database | SQLite (better-sqlite3, WAL mode) |
| Rate limiting | p-queue (per-stage concurrency + interval caps) |
| Lead verification | Gemini Flash + Google Search grounding |
| Email generation | [LLM Conveyors](https://llmconveyors.com) B2B Sales Agent |
| Email delivery | IMAP drafts (review before sending) |
| Dashboard | Built-in Node.js HTTP server |
| Orchestration | [n8n](https://n8n.io) (optional, for scheduling) |
| Runtime | Node.js 22, TypeScript, Docker |

## How is this different from other n8n outreach templates?

Most [n8n cold email templates](https://n8n.io/workflows/2833-smart-email-outreach-sequence-ai-powered-and-customizable/) require you to:

1. Manually find leads and put them in Google Sheets
2. Set up Apify or a scraper to get company data
3. Configure Hunter.io or Apollo for email finding
4. Write complex GPT prompts for email generation
5. Manage data flow between 6+ nodes
6. Handle errors, retries, and deduplication yourself

AutoPitch handles all of this in a single pipeline with built-in crash recovery, deduplication, cost tracking, and a visual dashboard. The n8n workflow is just 6 HTTP nodes calling the pipeline API.

## Project structure

```
src/
  api.ts                  # HTTP API + dashboard (setup modal, lead actions, pipeline controls)
  cli.ts                  # CLI: scrape | verify | generate | draft | pipeline | report
  config.ts               # .env + config.yml loader
  types.ts                # TypeScript interfaces
  db/
    schema.ts             # SQLite CREATE TABLE statements
    client.ts             # SQLite connection (WAL mode, foreign keys)
    queries.ts            # All prepared statements
  scrapers/
    yc.ts                 # yc-oss.github.io JSON API
    techcrunch.ts         # RSS feed + funding regex
    hackernews.ts         # HN Algolia (Show HN + Launch HN)
  verification/
    gemini-ground.ts      # Gemini Flash + Google Search grounding
  generation/
    llmconveyors.ts       # LLM Conveyors B2B Sales Agent SDK
  sending/
    imap-draft.ts         # IMAP draft creation (single connection, pooled)
  pipeline/
    runner.ts             # Stage orchestrator with p-queue rate limiting
n8n/
  workflows/
    master-pipeline.json  # n8n workflow (import into n8n UI)
docker-compose.yml        # pipeline-api + n8n containers
Dockerfile                # Node.js 22 + pnpm + better-sqlite3
```

## Resume capability

Every stage queries by status. Crash at any point, rerun picks up exactly where it left off:

| Stage | Picks up | Sets to | Dedup |
|-------|----------|---------|-------|
| Scrape | n/a | `scraped` | `INSERT OR IGNORE` on (company_name, source) |
| Verify | `scraped` | `verified` or `skipped` | Only unverified leads |
| Generate | `verified` | `generated` | Only verified leads |
| Draft | `generated` | `drafted` | Only generated leads |

## License

MIT

---

Built with [LLM Conveyors](https://llmconveyors.com) and [n8n](https://n8n.io).
