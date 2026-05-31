# Idealista Agent

A Telegram bot that helps search for rental housing on [idealista.com](https://idealista.com): recognizes listings (via links, screenshots, or copied text), generates personalized cover letters to the landlord in Spanish, and saves apartments to the user's Google Sheet.

Bot: [@st_1939_bot](https://t.me/st_1939_bot)

## Features

- **Tenant Profile** — interactive survey (`/start`, `/profile`), with results stored in Firestore.
- **Listing Recognition** — three input methods supported:
  - Link to idealista (the page is downloaded via Firecrawl, bypassing Imperva protection);
  - Screenshot of the listing (vision model);
  - Copied text of the listing.
- **Data Extraction** — extracts price, area, rooms, floor, address/area, and a brief summary (via OpenRouter, JSON-schema).
- **Letter Generation** — drafts polite and convincing cover letters in Spanish, customized to the tenant's profile and flat features.
- **Saving to Google Sheets** — once confirmed, the apartment is appended as a new row to the user's Google Sheet (comments/notes can be attached).

## Tech Stack

| Layer | Technology |
|------|-----------|
| Language / Runtime | Node.js + TypeScript (ESM, `module: NodeNext`) |
| Telegram Bot | [grammY](https://grammy.dev) + `@grammyjs/conversations` |
| HTTP (webhook) | Express |
| Database | Cloud Firestore (`firebase-admin`) |
| Spreadsheet Integration | Google Sheets API v4 (`googleapis`) |
| LLM | OpenRouter (OpenAI-compatible API), model `google/gemini-3.5-flash` |
| Scraping | [Firecrawl](https://firecrawl.dev) |
| Hosting | Google Cloud Run + Cloud Buildpacks (no Dockerfile required) |

## Project Structure

```
src/
  index.ts              # entry point: webhook (Express) or long polling
  config.ts             # environment variable configuration
  types.ts              # domain types (UserProfile, ApartmentData, UserDoc, sessions)
  utils.ts              # pure utility functions (link parsing, buildSheetRow) + tests
  bot/
    bot.ts              # grammY instance builder (plugins, conversations, handlers)
    conversation.ts     # step-by-step profile setup survey
    handlers.ts         # commands, messages, callback buttons, listing pipeline
    menu.ts             # inline keyboards and callback constants
  services/
    firestore.ts        # Firestore access (profiles, sessions, conversation storage)
    sheets.ts           # Google Sheets integration
    scraper.ts          # Firecrawl idealista page scraper
    llm.ts              # OpenRouter: data extraction + letter generation
```

## Local Development Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and fill in the values (see below).
3. Start in development mode (long polling):
   ```bash
   npm run dev
   ```

### Environment Variables

See `.env.example`. Key variables:

- `TELEGRAM_BOT_TOKEN` — your Telegram bot token.
- `OPENROUTER_API_KEY` — OpenRouter API key (for LLM).
- `FIRECRAWL_API_KEY` — Firecrawl API key (for scraping). Without this, only screenshots and text inputs work.
- `GOOGLE_APPLICATION_CREDENTIALS` (local, path to JSON) **or** `GOOGLE_CREDENTIALS_JSON` (JSON key string, for Cloud Run/Secret Manager).
- `GOOGLE_SERVICE_ACCOUNT_EMAIL` — technical email address displayed to the user for granting Editor rights.
- `USE_WEBHOOK` / `WEBHOOK_URL` — automatically enabled in Cloud Run (via the `K_SERVICE` environment variable).

Locally, Google APIs authenticate via Application Default Credentials (ADC) or a JSON file. On Cloud Run, authentication is managed automatically via the runtime service account.

## Scripts

```bash
npm run build   # tsc -> dist/
npm start       # node dist/index.js
npm run dev     # tsx watch src/index.ts (long polling)
npm test        # node --test across src/**/*.test.ts
```

## Deployment (Google Cloud Run)

The coordinates of the deployed service are kept in Claude's private memory. The basic command for redeployment is:

```bash
gcloud run deploy idealista-bot --source . \
  --region=europe-west1 \
  --service-account=<SA> \
  --no-cpu-throttling --min-instances=1 --timeout=300 \
  --project=idealista-agent-093440
```

Important flags (`--no-cpu-throttling`, `--min-instances=1`, `--timeout=300`) are mandatory: Scraping via Firecrawl takes ~60s and runs in the background, so the instance requires allocated CPU after responding to the Telegram webhook. Details are documented in `CLAUDE.md`.
