# Telegram Bot for Finding Apartments on Idealista

Design and implementation of a Telegram bot running in Google Cloud infrastructure. The bot automates apartment data gathering from idealista.com, saves them into a structured Google Sheet, and generates personalized cover letters in Spanish using AI (Gemini).

## Tech Stack and Infrastructure

- **Language**: Node.js + TypeScript (modern, fast, strict typing)
- **Bot Framework**: `grammy` (high-performance, modular, excellent TypeScript support)
- **Hosting**: **Google Cloud Run** (webhooks, auto-scaling to 0 when idle — makes hosting virtually free). Build is done via **Google Cloud Buildpacks** (without using a Dockerfile).
- **Database**: **Cloud Firestore** (serverless NoSQL DB for storing user sessions, rental profiles, and listing cache)
- **Google Sheets Integration**: **Google Sheets API v4** via a GCP **Google Service Account**
- **AI Component**: **Gemini 3.5 Flash** (via the official OpenRouter API, model `google/gemini-3.5-flash`) for:
  1. Extracting structured data from listing text/screenshots.
  2. Generating personalized letters in Spanish based on the tenant profile and apartment features.

---

## System Architecture and Use Cases

### 1. Use Case: Initial Tenant Profile Setup
Upon first startup (`/start` or `/profile`), the bot initiates an interactive survey and saves user profile data to Firestore:
1. Number of tenants (single, couple, family).
2. Professional status (contract type: permanent/indefinido, job area, tenure).
3. Total income (crucial for solvency validation in Spain).
4. Pets (type, size).
5. Desired move-in date and special requests.
6. Google Sheet link (the user grants Editor permissions to the provided service account email and sends the sheet link to the bot).

### 2. Use Case: Adding an Apartment (Hybrid Parsing)
```mermaid
sequenceDiagram
    actor User as User
    participant Bot as Telegram Bot (Cloud Run)
    participant Scraper as Scraper Service
    participant Gemini as Gemini 3.5 Flash
    participant Sheets as Google Sheets API

    User->>Bot: Sends Idealista link
    Bot->>Scraper: Tries downloading the page
    alt Successfully downloaded
        Scraper-->>Bot: Page HTML
        Bot->>Gemini: Parse HTML/text
    else Blocked (403 / Captcha)
        Scraper-->>Bot: Blocking error
        Bot-->>User: "Request blocked by Idealista. Please send a screenshot of the listing or copy and paste its text"
        User->>Bot: Sends screenshot or copied text
        Bot->>Gemini: Recognize screenshot/text (Multimodal)
    end
    Gemini-->>Bot: Structured JSON (Price, area, address, etc.)
    
    Bot->>Gemini: Generate cover letter to the landlord in Spanish<br/>(User Profile + Apartment Data)
    Gemini-->>Bot: Cover letter text in Spanish
    
    Bot-->>User: Shows recognized apartment data and drafted letter.<br/>Buttons: [Add to sheet] [Add comment] [Cancel]
    
    User->>Bot: Clicks "Add to sheet"
    Bot->>Sheets: Append row to Google Sheet
    Sheets-->>Bot: Success
    Bot-->>User: "Apartment successfully added to the sheet!"
```

---

## Database Design (Cloud Firestore)

We will use two main collections:

### 1. `users` Collection
A document for each user (document ID = Telegram `chatId`):
```json
{
  "chatId": 123456789,
  "createdAt": "2026-05-29T21:00:00.000Z",
  "spreadsheetId": "1aBcDeFgHiJkLmNoPqRsTuVwXyZ...",
  "profile": {
    "importantFacts": "IT professionals, permanent contracts (contrato indefinido), total income 5000€/month, couple, no pets",
    "additionalInfo": "clean, non-smokers, ready to provide Spanish bank statements, looking to move in as soon as possible"
  },
  "session": {
    "state": "IDLE",
    "pendingApartment": null
  }
}
```

### 2. `conversations` Collection (for Grammy Session Storage)
Used to store temporary dialog states (for webhook mode + scale-to-zero persistence).

---

## Google Sheet Structure

The spreadsheet is created by the user, and the bot writes data into the following columns:
1. **Date Added** (e.g., `05/29/2026`)
2. **Address / Area** (e.g., `Calle de Atocha, Madrid`)
3. **Price (€)** (e.g., `1400`)
4. **Rooms** (e.g., `2`)
5. **Area (m²)** (e.g., `75`)
6. **Price per m² (€/m²)** (computed field, formula `=C2/E2` or calculated directly)
7. **Floor** (e.g., `3º exterior con ascensor`)
8. **Link** (hyperlink to idealista)
9. **Letter (EN)** (AI-generated text in English for user reference)
10. **Letter (ES)** (AI-generated text in Spanish for quick copying)
11. **Peculiarities / What to check** (listing notes/questions to ask in English)
12. **Contact Status** (dropdown: `Not Contacted` / `Sent` / `Rejected` / `Viewing Scheduled` / `Withdrawn`)
13. **Comments** (personal remarks)

---

## Proposed Project Structure (Workspace)

```
idealista-agent/
├── src/
│   ├── index.ts                # Entry point, Express server for Cloud Run webhooks
│   ├── config.ts               # Configuration, reading environment variables
│   ├── bot/
│   │   ├── bot.ts              # Grammy bot initialization
│   │   ├── handlers.ts         # Command handlers (/start, /profile, /help)
│   │   ├── conversation.ts     # Grammy conversations (profile survey, apartment confirmation)
│   │   └── menu.ts             # Interactive menus and buttons
│   ├── services/
│   │   ├── firestore.ts        # Firestore client, saving profiles and sessions
│   │   ├── sheets.ts           # Google Sheets API integration (Service Account)
│   │   ├── llm.ts              # OpenRouter service (data extraction and letter generation)
│   │   └── scraper.ts          # Idealista HTML page downloader
│   └── types.ts                # Domain types and interfaces
├── package.json
└── tsconfig.json
```

---

## Development and Implementation Roadmap

### Step 1: Environment Preparation and Project Skeleton
1. Initialize npm project and configure TypeScript (no Dockerfile needed as build is done via Cloud Buildpacks).
2. Set up basic dependencies (`grammy`, `googleapis`, `firebase-admin`, `express`).
3. Set up directory structures and a basic Express server to handle incoming webhooks.

### Step 2: Implementation of the AI Service (OpenRouter)
1. Write prompts for data extraction from unstructured listing texts or screenshots using Structured Outputs (JSON Schema).
2. Write prompts for cover letter generation in English and Spanish based on user profile and apartment parameters.

### Step 3: Google Sheets and Firestore Integrations
1. Configure Firestore connection to save profiles, sessions, and conversation states.
2. Configure Google Sheets connection via JWT (service account) and row appending functions.

### Step 4: Telegram Bot Logic
1. Create the interactive profile setup menu (`/profile`).
2. Create the flow for processing links, screenshots, and text.
3. Add interactive confirmation buttons ("Add to sheet", "Add comment").

### Step 5: Deployment to Google Cloud Run
1. Automatically build the container using Google Cloud Buildpacks (`gcloud run deploy` compiles directly from sources).
2. Set up the GCP Service Account and store secrets in Secret Manager (Telegram Token, Google credentials, OpenRouter key).
3. Deploy the container to Cloud Run and point the Telegram Webhook to the Cloud Run URL.

---

## Verification Plan

### Local Testing
1. **AI Extractor Test**: Run the test suite on real idealista screenshot texts and copy-pastes to verify recognition quality.
2. **Google Sheets Test**: Test actual row appending to a real Google Sheet via the service account.
3. **Local Bot Startup**: Launch the bot in Long Polling mode to verify all conversation scenarios and buttons.

### Cloud Testing
1. Check successful deployment to Google Cloud Run and verify log ingestion in Cloud Logging.
2. Verify scale-to-zero behaviors and fast "cold starts" when receiving webhooks from Telegram.
3. Complete end-to-end test: link submission -> fallback handling -> screenshot submission -> letters generation -> saving to sheet.
