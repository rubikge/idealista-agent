# CLAUDE.md

Guidance for working in this repository. Read alongside `README.md` (user-facing overview) and `implementation-plan.md` (original design doc).

## What this is

A Telegram bot (`@st_1939_bot`) to help search for rental housing on idealista.com. It recognizes listings, generates a personalized cover letter in Spanish, and saves apartments to the user's Google Sheet. Deployed on Google Cloud Run in webhook mode.

## Commands

```bash
npm run dev     # local development, long polling (tsx watch)
npm run build   # tsc -> dist/
npm test        # node --test (src/**/*.test.ts)
npm start       # launch the built version
```

Tests use the built-in `node:test` + `tsx` loader. There are a few tests and they cover pure functions (`utils.ts`, `scraper.ts` parser).

## Conventions

- **Language**: TypeScript, strict (`strict: true`), ESM with `module/moduleResolution: NodeNext`. Imports of local modules **must specify the `.js` extension** (`'./config.js'`), even for `.ts` files — otherwise NodeNext won't resolve the path.
- **Comments and user strings — in English.** Logs, reply messages, and JSDoc are written in English; follow this style.
- **LLM System Prompts — in English**, output strings from LLM — in the target language (currently Spanish for letters, English for summaries).
- **Pure functions should be extracted to `utils.ts`** and covered by tests (`utils.test.ts`) — follow the TDD guidelines from the user's global rules. Keep business logic separate from grammY handlers so it can be unit-tested without mocking the bot.
- Firestore does not accept `undefined` — before writing, objects must be sanitized (see `saveUserProfile` or the `sanitizeForFirestore` utility).

## Architecture

The entry point `src/index.ts` determines the mode: **webhook** (Express, when `K_SERVICE`/`USE_WEBHOOK` is set) or **long polling** (locally). The bot is initialized in `bot/bot.ts`: the `conversations` plugin uses persistent storage in Firestore, the profile dialog is registered, and then `registerHandlers` is called.

### Data (Firestore, collection `users`, doc id = chatId)

`UserDoc` (`types.ts`): `profile: UserProfile`, `spreadsheetId`, `session: UserSession`. The session stores the `state` (`IDLE` | `AWAITING_NOTE`) and `pendingApartment` — the apartment awaiting confirmation to be added to the sheet. The state of the `conversations` plugin is stored in a separate collection `conversations` (needed for webhooks + scale-to-zero, otherwise multi-step dialogs are lost between requests).

### Listing Processing Flow (`handlers.ts`)

1. User sends a link, a screenshot, or copied text.
2. `processListing` runs **in the background** via `runInBackground` (see below), while the webhook responds instantly.
3. If a link is provided, the page is downloaded via Firecrawl (`scraper.ts`).
4. `extractApartmentData` (`llm.ts`) — extracts structured fields using JSON-schema.
5. `generateApplicationMessage` (`llm.ts`) — drafts a Spanish application letter.
6. The apartment is saved as `pendingApartment`, and the user is shown the card + inline confirmation buttons (`menu.ts`).
7. Clicking "Add to sheet" triggers `appendApartmentToSheet` (`sheets.ts`), which writes a row mapped by column headers (`buildSheetRowByHeaders` in `utils.ts`).

### LLM (`llm.ts`)

A single low-level `chatCompletion` utility sends requests to OpenRouter (`https://openrouter.ai/api/v1/chat/completions`, model `google/gemini-3.5-flash`) using the native `fetch` API. It supports text and vision (image_url with data-URL) inputs and JSON-schema via `response_format`. Data extraction uses `temperature: 0.1`; letters use `temperature: 0.7`.

## Critical gotchas (Cloud Run)

- **Background processing is mandatory.** Telegram considers a webhook failed if a response is not received within ~10 seconds and infinitely retries the update → causing the bot to hang. Firecrawl scraping takes ~60 seconds, which is why heavy processing is offloaded to `runInBackground` (fire-and-forget), while a 200 OK is returned to the webhook instantly.
- **Background tasks need CPU after response** → deployment must specify `--no-cpu-throttling --min-instances=1 --timeout=300`, otherwise the instance will be throttled/terminated before the background work completes.
- Firecrawl fetch timeout is set to 120 seconds (`AbortSignal.timeout`).
- Webhook is set up on a "secret" path `/<bot.token>`; the setup uses `drop_pending_updates: true` to clear any accumulated Telegram retry queue.

## External services

- **OpenRouter** — LLM (key: `OPENROUTER_API_KEY`). Switched to OpenRouter from direct Gemini API to avoid 429 errors on the Gemini key. The old `services/gemini.ts` was deleted and is no longer used.
- **Firecrawl** — Idealista page scraping bypassing Imperva (key: `FIRECRAWL_API_KEY`).
- **Google** — Firestore + Sheets using a single service account. On Cloud Run, authorization is handled via the runtime Service Account; the user grants Editor rights to this SA email on their sheet.
