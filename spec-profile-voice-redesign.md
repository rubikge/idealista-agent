# Specification: Profile Redesign, Voice Input, and Bilingual Letters

Status: Draft for alignment · Date: 2026-05-30

## 1. Goal

Redesign the tenant profile input method and structure, introduce voice input for the profile, rewrite the letter generation prompt for a bilingual short format, and save the bilingual response in Telegram and the user's Google Sheet.

Aligned design decisions:
- **Profile = 2 fields**: `importantFacts` (key facts, ≤200 chars) and `additionalInfo` (add. context, ≤500 chars). The old 7 fields are removed from the data model and prompts.
- **Voice input is accepted only during the profile step** (creation/editing), not in the general listing processing flow.
- **STT via OpenRouter** using audio input in chat completions with the `google/gemini-3.5-flash` model (same provider/key as currently).
- **Writing to Sheets is header-aware** (column name matching in the first row). If a column is missing, it is appended to the end of the sheet. The bilingual response goes into two columns: "Letter (EN)" and "Letter (ES)".

---

## 2. Data Model Changes

### 2.1 `UserProfile` (`src/types.ts`)

Before: `tenantsCount, relationship, employment, income, pets, moveInDate, additionalInfo`.

After:
```ts
export interface UserProfile {
  importantFacts?: string;   // ≤ 200 characters — key facts for the letter
  additionalInfo?: string;   // ≤ 500 characters — additional context, selected for the apartment
}
```

`ApartmentData` is supplemented with bilingual letters and listing notes:
```ts
draftedMessageEn?: string;   // letter in English (for the user)
draftedMessageEs?: string;   // letter in Spanish (to send to the landlord)
listingNotesEn?: string;     // notes about the listing in English: peculiarities,
                             // what to check, questions to ask
```
The old `draftedMessage` field (Spanish only) is removed; all references to it are updated.

**Compatibility**: Old profiles in Firestore (with 7 fields) are considered incomplete when read — users are prompted to regenerate the profile (a banner in `/profile` and upon the first listing). No automated migration 7→2 is performed (the user chose to "replace with 2 fields"). Character limits (200/500) are clamped at the saving stage.

### 2.2 Limits as Constants
Introduce `IMPORTANT_FACTS_MAX = 200`, `ADDITIONAL_INFO_MAX = 500`, `MESSAGE_MAX = 300` in `utils.ts`, along with a pure function `clampText(text, max)` (cutting at word boundaries without breaking words where possible) — covered by tests.

---

## 3. Profile Setup Flow (`src/bot/conversation.ts`)

New setup scenario instead of 8 steps:

1. **Single Question Block**: The bot explains in one message what details are useful to provide (who will reside, employment/contract, income, pets, move-in date, etc.) and asks the user to send all of it in **one message — via text or voice**.
2. The user responds with text **or** a voice message (`message:voice` / `message:audio`).
   - If voice → `transcribeProfileAudio` (§5.1): one call to the audio model = recognition + translation to EN + summarization into 2 blocks.
   - If text → `summarizeProfile` (§5.2): translation to EN + summarization into 2 blocks.
3. **No Confirmation**: The bot saves the `profile` to Firestore immediately, shows the resulting two blocks (important facts / additional info), and informs the user that key edits can be done via the `/profile` command.
4. Google Sheet linking remains a separate step (via URL link), only if `spreadsheetId` is not set yet.

`/cancel` works on all steps (as it does now). There are no confirmation/re-do buttons at this stage — adjustments are made via `/profile`.

---

## 4. `/profile` Command (`src/bot/handlers.ts`)

If a profile exists, show the card:
```
📋 Your Profile
⭐ Important Facts: <importantFacts>
ℹ️ Add. Info: <additionalInfo>
```
and an inline keyboard with three actions:
- **✏️ Edit Important Facts** — prompts for **simple text input** for `importantFacts`. No voice, no LLM processing: the input is clamped to 200 characters (`clampText`) and saved as is.
- **✏️ Edit Add. Info** — same for `additionalInfo`, clamped to 500 characters.
- **🔄 Regenerate Profile** — starts the full survey in §3 (voice/summarization).

New callback constants in `menu.ts`: `PROFILE_EDIT_FACTS`, `PROFILE_EDIT_INFO`, `PROFILE_REGEN` + keyboard `profileMenuKeyboard()`. Direct editing of a single field is implemented using session state (similar to `AWAITING_NOTE`): add states `AWAITING_FACTS` / `AWAITING_INFO`, and upon the next text message save the value to the correct profile field.

If no profile exists, launch the setup conversation as usual.

---

## 5. Voice/Text Profile Processing Pipeline (`src/services/llm.ts`)

All calls are routed through the existing low-level `chatCompletion` function (OpenRouter). We introduce **two model constants** in `llm.ts`:
- `MODEL_NAME = 'google/gemini-3.5-flash'` — text tasks (data extraction, text summarization, letter generation), as it is now.
- `AUDIO_MODEL = 'google/gemini-3.5-flash'` — voice processing (audio input via chat completions).

Audio request structure in OpenRouter:
```jsonc
content: [
  { "type": "text", "text": "<instruction>" },
  { "type": "input_audio", "input_audio": { "data": "<base64>", "format": "ogg" } }
]
```
Supported formats: `wav, mp3, aiff, aac, ogg, flac, m4a, pcm16, pcm24`. Audio URLs are not supported — only base64. The `chatCompletion` function is extended with a `model` parameter to switch models on call.

### 5.1 `transcribeProfileAudio(buffer, format): Promise<{ importantFacts, additionalInfo }>`
**A single call** to `AUDIO_MODEL` combines transcription + translation + summarization (the audio model accepts audio and returns text as instructed):
- `content`: `input_audio` (voice base64) + text instruction (in English);
- instruction: "transcribe the audio, translate to English, return JSON with two blocks" — same logic as in §5.2;
- output via JSON-schema `{ importantFacts (≤200), additionalInfo (≤500) }`.
- `format` is determined by the Telegram file type: voice (`voice`) → `'ogg'`; uploaded audio file (`audio`) → by mime/extension (`mp3`/`m4a`/…).

Downloading the Telegram file is handled by reusing the `downloadTelegramFile` function.

### 5.2 `summarizeProfile(rawText): Promise<{ importantFacts: string; additionalInfo: string }>`
The path for **text** profile input. A single call to `MODEL_NAME`, **system prompt in English**, returning JSON-schema:
- translate the input text to English (if not in English);
- extract **important facts** — the most weight-carrying for a Spanish landlord (permanent employment/contrato indefinido, income, household composition, pets, move-in date), clamped to ≤200 characters;
- **additional info** — other useful context, ≤500 characters;
- low temperature (~0.2).

> Both voice and text paths return the same `{ importantFacts, additionalInfo }` structure, making conversation handler processing uniform. The profile is stored in English (useful for the subsequent English letter generation prompt). Once saved, it is shown to the user.

### 5.3 `generateApplicationMessage(profile, apartment): Promise<{ en: string; es: string; notesEn: string }>` — rewritten
**Entire prompt in English.** Rules:
- **Spanish** letter (`es`) **must be at most 300 characters**; the English letter (`en`) has no length limit (it conveys the same meaning for the tenant).
- **Must** incorporate important facts from `importantFacts`.
- Select and weave in details from `additionalInfo` relevant to this specific apartment (based on its `descriptionSummary`/address/price). Do not dump everything — select what fits.
- Tone — polite, interested, natural.
- Letters are returned in two languages: `en` (in English, for the user) and `es` (in Spanish, for the landlord, matching meaning).
- **Third field `notesEn`** (in English) — notes about the listing for the user: peculiarities, what to check, questions to ask the landlord.
- Output strictly via JSON-schema `{ en: string, es: string, notesEn: string }`.

`temperature` ~0.7. The returned values are mapped to `apartment.draftedMessageEn/Es` and `apartment.listingNotesEn`.

---

## 6. Output in Telegram (`src/bot/handlers.ts`)

After generation, show both letter versions and the listing notes:
```
✉️ Letter Drafts

🇬🇧 <draftedMessageEn>

🇪🇸 <draftedMessageEs>

🔎 Peculiarities / What to check:
<listingNotesEn>
```
along with the existing confirmation keyboard (add to sheet / add comment / cancel). The apartment card remains unchanged.

---

## 7. Writing to Google Sheets (`src/services/sheets.ts`, `src/utils.ts`)

Transition from **positional** writing (`A:K`, fixed `buildSheetRow`) to **header-aware**:

1. Read the header row (the first row of the sheet).
2. For each apartment field, find the column by header name (full set below).
3. If a header is missing, **append a new column to the end** of the first row and write there.
4. Construct a row of values in the actual column order and perform `append`.

Set of headers: `Date Added, Address / Area, Price (€), Rooms, Area (m²), Price per m² (€/m²), Floor, Link, Letter (EN), Letter (ES), Peculiarities / What to check, Contact Status, Comments`.

The old "Cover Letter" column is replaced by two: "Letter (EN)" / "Letter (ES)", and "Peculiarities / What to check" (`listingNotesEn`) is added. In existing user spreadsheets, missing columns are appended automatically (step 3), ensuring no data is lost.

The pure mapping logic "fields → row by headers" is extracted to `utils.ts` (e.g., `buildSheetRowByHeaders(apartment, headers, dateStr)` + `ensureHeaders(headers): {headers, added}`) and covered by tests. Sheets network calls remain in `sheets.ts`.

---

## 8. Open Questions / Risks

1. **OGG/Opus support in Gemini.** Telegram voice is an OGG container with the **Opus** codec. OpenRouter lists `ogg` (as "OGG Vorbis") but does not explicitly name Opus. Gemini natively accepts ogg/opus, allowing transcription + translation + summarization in a single step without ffmpeg.

Decided:
- The 300 character limit applies **only to the Spanish letter** (`es`); the English version (`en`) has no limit.
- Profile setup stage — **without confirmation buttons**; edits only via `/profile`.
- Editing individual fields in `/profile` — **simple text without LLM**.

---

## 9. Affected Files

| File | Change |
|------|-----------|
| `src/types.ts` | new `UserProfile` (2 fields), `ApartmentData` (en/es letters + `listingNotesEn`), new `ConversationState` (`AWAITING_FACTS`/`AWAITING_INFO`) |
| `src/utils.ts` | `clampText`, limits constants, `buildSheetRowByHeaders` / header logic, remove old `buildSheetRow` |
| `src/utils.test.ts` | tests for clamp and header-aware mapping |
| `src/services/llm.ts` | extend `chatCompletion` with `model` parameter; add `AUDIO_MODEL`; `transcribeProfileAudio` (audio input), `summarizeProfile` (text), rewrite `generateApplicationMessage` (bilingual + `notesEn`, JSON-schema), remove old profile fields from prompt |
| `src/services/sheets.ts` | header-aware `append`, auto-appending columns (incl. "Letter (EN/ES)", "Peculiarities / What to check") |
| `src/bot/conversation.ts` | single question block + voice input + summarization, saving **without confirmation** |
| `src/bot/handlers.ts` | `/profile` with buttons (editing fields as simple text via `AWAITING_FACTS/INFO`), process `message:voice` during profile setup, display bilingual letters + notes, update `formatApartmentCard`/`requireProfile` |
| `src/bot/menu.ts` | new callback constants and profile keyboards |
| `src/index.ts` | menu items |

---

## 10. Implementation Plan (TDD)

1. **Types + Utils** (red→green): limit constants, `clampText`, `buildSheetRowByHeaders` + tests.
2. **Sheets**: header-aware writing built on top of the new util logic.
3. **LLM**: extend `chatCompletion` with a `model` parameter; `summarizeProfile` and bilingual `generateApplicationMessage` (JSON-schema).
4. **Audio Verification**: verify Telegram voice (ogg/opus) in Gemini.
5. **Conversation**: single block + voice + confirmation.
6. **Handlers/Menu**: `/profile` buttons, bilingual letter outputs, `message:voice`.
7. Manual verification locally (long polling), followed by redeployment to Cloud Run.
