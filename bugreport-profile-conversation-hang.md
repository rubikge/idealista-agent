# Bug Report: Bot Hanging during Profile Setup (Voice Input)

Status: Causes identified, temporarily bypassed manually · Code fix required · Date: 2026-05-30

## Symptom

When testing the new profile setup flow, the bot "did not respond" after sending a voice message in `/profile`. A recognition error was received, and any subsequent messages (including `/start`, `/cancel`) were ignored — the bot hung.

## What Actually Happened (Chain of 3 Causes)

### 1. `gpt-audio-mini` does not accept ogg/opus ✅ Already fixed in code
- Telegram voice = OGG container with **Opus** codec.
- `openai/gpt-audio-mini` via OpenRouter only accepts `wav`/`mp3` → returned `HTTP 400: Invalid value: 'ogg'. Supported values are: 'wav' and 'mp3'`.
- **Fix (done):** Switched `AUDIO_MODEL` to `google/gemini-3.5-flash` (`src/services/llm.ts`). Gemini natively accepts ogg/opus (verified via probe script, HTTP 200). A single call does speech-to-text + translation + summarization without transcoding (no ffmpeg needed on Cloud Run). See `idealista-bot-audio-stt` memory.

### 2. Dialog Stuck due to `catch` loop ⚠️ CODE FIX REQUIRED
- In `setupProfileConversation` (`src/bot/conversation.ts`), the recognition is wrapped in a `try/catch` inside `while (!profile)`. On error (ogg-400), the catch logs, sends "❌ Failed to process...", and the loop **returns to `conversation.waitFor(...)`** — leaving the dialog active.
- The active dialog state is persisted in Firestore (collection `conversations`, doc id = chatId). It **survived process restarts**.
- Upon the next update (`/start`), the `@grammyjs/conversations` plugin **resumed** the dialog and fed `/start` into `waitFor` as user input — instead of triggering the `/start` command handler. Hence, there was **no way to exit** the stuck conversation using standard commands.
- On resumption, the dialog **replays** steps. It appears the previously abandoned `conversation.external` call (file download + audio call) **was executed again**, and the long/hanging audio call blocked the event loop → preventing subsequent `getUpdates` from executing → freezing the entire bot in long polling.

### 3. 409 Conflict from frequent restarts ℹ️ Operational, not a code bug
- In grammy, when `error_code === 409` (`node_modules/grammy/out/bot.js`, `handlePollingError`), the error is **thrown** → `loop()` terminates → `bot.start()` resolves → the process exits.
- Every restart (hot-reload from `tsx watch` + manual restarts) left a hanging `getUpdates` connection on Telegram's side (~50s). The next startup caught a 409 and crashed. Bypassed by pausing for ~60s without polling, followed by a clean startup.

## What has been done manually (temporarily)

- Switched the audio model to Gemini (already a permanent code fix).
- Deleted the stuck dialog: `conversations/63277017` and reset the user session to `{state: 'IDLE', pendingApartment: null}` via a one-off script (already deleted).

## What needs to be fixed in code (TODO)

### A. Dialog Exit via Commands (High Priority)
Currently `/start`, `/help`, `/profile` sent during an active dialog are swallowed by `waitFor`. A reliable exit path is needed:
- In `setupProfileConversation`, treat `/cancel` AND `/start` (ideally any `/command`) as exit signals — currently only `/cancel` is handled.
- Consider setting up a top-level `bot.command('cancel', ...)` with `ctx.conversation.exit()` (the conversations plugin can exit an active dialog from the outside) to ensure cancellation works even during hangs.

### B. Do Not Loop Dialog on Recognition Errors (High Priority)
The current `catch` within the `while` loop keeps the dialog active and vulnerable to repeat failures. Options:
- Upon a recognition error, **exit the conversation** (notify the user and terminate) rather than silently returning to `waitFor`. The user can manually retry using `/profile`.
- Alternatively, limit the number of retries (e.g., to 2) before exiting.

### C. Protect Heavy Calls with a Timeout (Medium Priority)
`transcribeProfileAudio` / `summarizeProfile` / `generateApplicationMessage` and `downloadTelegramFile` should have timeouts (`AbortSignal.timeout`) to prevent hung network calls from locking the bot indefinitely. Firecrawl already has a timeout — do the same for OpenRouter and Telegram getFile.

### D. Do Not Block Polling with Heavy Profile Operations (Medium Priority)
Listing recognition runs in the background, but profile audio processing runs **synchronously inside the conversation**, blocking sequential long polling. On Cloud Run (webhook), this is critical — the webhook will timeout (see CLAUDE.md regarding the 10-second limit and `runInBackground`). Ensure audio processing fits in the webhook limit or offload it asynchronously.

### E. Idempotency of `conversation.external` Replays (Low Priority / Research)
Understand why the previously thrown `external` ran again on resumption. Perhaps errors in `external` are not cached and the step is re-executed. Check `@grammyjs/conversations` v2 behavior and catch errors INSIDE `external` if necessary, returning a marker instead of throwing.

## How to Reproduce (for regression testing)
1. Make `transcribeProfileAudio` throw an error (e.g., temporarily restore the old `AUDIO_MODEL`).
2. Send a voice message in `/profile` → get an error.
3. Send `/start` → Expected (after fix A): the dialog exits, and the bot responds. Before the fix: `/start` is swallowed, and the bot hangs.

## Affected Files
- `src/bot/conversation.ts` — A, B, C, E.
- `src/services/llm.ts` — C (timeouts).
- `src/services/telegram.ts` — C (timeout on `downloadTelegramFile`).
- `src/bot/handlers.ts` / `src/index.ts` — A (top-level `/cancel` with exit), D.
