import { config } from '../config.js';
import { ApartmentData, UserProfile } from '../types.js';
import {
  clampText,
  IMPORTANT_FACTS_MAX,
  ADDITIONAL_INFO_MAX,
  MESSAGE_MAX,
} from '../utils.js';

if (!config.openRouterApiKey) {
  throw new Error('OPENROUTER_API_KEY must be specified in environment variables.');
}

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
// Text tasks (data extraction, text summarization, letter generation).
const MODEL_NAME = 'google/gemini-3.5-flash';
// Audio processing (audio-input via chat completions). We use Gemini instead of
// openai/gpt-audio-mini: the latter accepts only wav/mp3, whereas Telegram voice
// messages arrive in ogg/opus. Gemini natively accepts ogg/opus (verified
// empirically), so a single call = recognition + translation + summarization without
// transcoding (ffmpeg on Cloud Run is not needed).
const AUDIO_MODEL = 'google/gemini-3.5-flash';

// JSON schema for extracting apartment data
const apartmentSchema = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'Listing title (e.g., "Piso en alquiler en calle de Atocha")' },
    address: { type: 'string', description: 'Address or area (e.g., "Malasaña, Madrid" or "Calle de Atocha")' },
    price: { type: 'integer', description: 'Rent cost in euros per month (number only)' },
    rooms: { type: 'integer', description: 'Number of rooms or bedrooms (dormitorios)' },
    area: { type: 'integer', description: 'Apartment area in square meters (number only)' },
    floor: { type: 'string', description: 'Floor and features (e.g., "3º exterior con ascensor", "Bajo", "1ª planta")' },
    descriptionSummary: { type: 'string', description: 'A brief and concise summary of the apartment in English (1-2 sentences): main pros and cons, renovation status.' }
  },
  required: ['price', 'area']
};

// Profile schema: two blocks in English.
const profileSchema = {
  type: 'object',
  properties: {
    importantFacts: {
      type: 'string',
      description:
        'The most important facts for a Spanish landlord (stable/indefinite employment, income, who lives there, pets, move-in date). In English, max 200 characters.',
    },
    additionalInfo: {
      type: 'string',
      description:
        'Other useful context about the tenant. In English, max 500 characters.',
    },
  },
  required: ['importantFacts', 'additionalInfo'],
};

// Schema for bilingual letter + listing notes
const messageSchema = {
  type: 'object',
  properties: {
    en: { type: 'string', description: 'The application letter in English (for the user).' },
    es: { type: 'string', description: 'The application letter in Spanish (for the landlord), max 300 characters.' },
    notesEn: { type: 'string', description: 'Notes about the listing in English: peculiarities, what to pay attention to, questions to ask the landlord.' },
  },
  required: ['en', 'es', 'notesEn'],
};

type ChatMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string | any[];
};

/**
 * Low-level OpenRouter call (OpenAI-compatible chat completions API).
 */
async function chatCompletion(opts: {
  messages: ChatMessage[];
  temperature?: number;
  responseSchema?: object;
  schemaName?: string;
  model?: string;
}): Promise<string> {
  const body: any = {
    model: opts.model || MODEL_NAME,
    messages: opts.messages,
    temperature: opts.temperature,
  };

  if (opts.responseSchema) {
    body.response_format = {
      type: 'json_schema',
      json_schema: {
        name: opts.schemaName || 'result',
        schema: opts.responseSchema,
      },
    };
  }

  const response = await fetch(OPENROUTER_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.openRouterApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`OpenRouter returned error ${response.status}: ${errText}`);
  }

  const json = (await response.json()) as any;
  const content = json?.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error('OpenRouter returned an empty response.');
  }
  return content as string;
}

/**
 * Extracts structured apartment data from text or an image (screenshot)
 */
export async function extractApartmentData(
  input: { text?: string; imageBuffer?: Buffer; mimeType?: string }
): Promise<ApartmentData> {
  const userPrompt = 'Extract structured information about the apartment from the provided data in Spanish/English. Fill in all schema fields. The descriptionSummary field must be in ENGLISH.';

  let messages: ChatMessage[];

  if (input.text) {
    messages = [
      { role: 'user', content: userPrompt + '\n\nListing text:\n' + input.text },
    ];
  } else if (input.imageBuffer && input.mimeType) {
    messages = [
      {
        role: 'user',
        content: [
          { type: 'text', text: userPrompt },
          {
            type: 'image_url',
            image_url: {
              url: `data:${input.mimeType};base64,${input.imageBuffer.toString('base64')}`,
            },
          },
        ],
      },
    ];
  } else {
    throw new Error('Either text or an image must be provided for recognition.');
  }

  try {
    const text = await chatCompletion({
      messages,
      temperature: 0.1, // Low creativity for precise fact extraction
      responseSchema: apartmentSchema,
      schemaName: 'apartment',
    });

    const data = JSON.parse(text) as ApartmentData;

    // Automatically calculate price per sq. meter if price and area exist
    if (data.price && data.area) {
      data.pricePerMeter = Math.round(data.price / data.area);
    }

    return data;
  } catch (err) {
    console.error('Error during data extraction via OpenRouter:', err);
    throw err;
  }
}

// Core instruction for profile summarization (shared for text and voice).
const PROFILE_SUMMARY_INSTRUCTION = `You process a rental applicant's free-form description of themselves for use on idealista.com (Spain).
Your task:
1. If the input is not in English, translate it to English.
2. Produce "importantFacts": the most decisive facts for a Spanish landlord — stable employment (especially "contrato indefinido"), income, who will live in the flat, pets, desired move-in date. Maximum 200 characters.
3. Produce "additionalInfo": any other useful context (cleanliness, non-smoking, references, bank statements, length of stay, etc.). Maximum 500 characters.
Be concise and factual. Do not invent facts that were not provided. Output strictly via the JSON schema.`;

/** Parses the JSON of the profile summarization response and clamps fields under limits. */
function parseProfileResult(raw: string): { importantFacts: string; additionalInfo: string } {
  const data = JSON.parse(raw) as { importantFacts?: string; additionalInfo?: string };
  return {
    importantFacts: clampText((data.importantFacts || '').trim(), IMPORTANT_FACTS_MAX),
    additionalInfo: clampText((data.additionalInfo || '').trim(), ADDITIONAL_INFO_MAX),
  };
}

/**
 * Summarization of TEXT profile input: translation to English + two blocks.
 */
export async function summarizeProfile(
  rawText: string
): Promise<{ importantFacts: string; additionalInfo: string }> {
  const text = await chatCompletion({
    messages: [
      { role: 'system', content: PROFILE_SUMMARY_INSTRUCTION },
      { role: 'user', content: rawText },
    ],
    temperature: 0.2,
    responseSchema: profileSchema,
    schemaName: 'profile',
  });

  return parseProfileResult(text);
}

/**
 * Processing of VOICE profile input: a single audio model call combines
 * speech recognition + translation to English + summarization into two blocks.
 * `format` — audio format (`ogg` for Telegram voice, otherwise by extension).
 */
export async function transcribeProfileAudio(
  buffer: Buffer,
  format: string
): Promise<{ importantFacts: string; additionalInfo: string }> {
  const text = await chatCompletion({
    model: AUDIO_MODEL,
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text:
              'Transcribe the attached audio, then follow these instructions.\n\n' +
              PROFILE_SUMMARY_INSTRUCTION,
          },
          {
            type: 'input_audio',
            input_audio: {
              data: buffer.toString('base64'),
              format,
            },
          },
        ],
      },
    ],
    temperature: 0.2,
    responseSchema: profileSchema,
    schemaName: 'profile',
  });

  return parseProfileResult(text);
}

/**
 * Generates a bilingual cover letter (EN + ES) and listing notes (EN).
 */
export async function generateApplicationMessage(
  profile: UserProfile,
  apartment: ApartmentData
): Promise<{ en: string; es: string; notesEn: string }> {
  const systemInstruction = `You are a professional real-estate communication assistant helping a tenant apply for a flat on idealista.com (Spain).
You write a polite, warm, genuinely interested application message to the landlord/agent, and notes about the listing for the tenant.

Rules:
1. The Spanish letter ("es") MUST be at most ${MESSAGE_MAX} characters. The English letter ("en") has no length limit — it conveys the same meaning for the tenant.
2. The Spanish letter must use idiomatic, polite Castilian Spanish, address the recipient politely, state interest in this specific flat, and request a viewing.
3. You MUST incorporate the tenant's "important facts" into the letter (especially stable employment / contrato indefinido, income, who lives there, pets, move-in date).
4. From "additional info", pick and weave in whatever is relevant to THIS specific flat (based on its description summary / address / price). Do not dump everything — choose what fits.
5. "en" and "es" must carry the same meaning (en is the English version for the tenant, es is the Spanish version to send to the landlord).
6. "notesEn" (in English): notes about the listing for the tenant — peculiarities of the listing, what to pay attention to, and which questions to ask the landlord.
7. Output strictly via the JSON schema. No markdown, no extra commentary.`;

  const userPrompt = `=== TENANT PROFILE ===
Important facts: ${profile.importantFacts || 'Not specified'}
Additional info: ${profile.additionalInfo || 'Not specified'}

=== APARTMENT ===
Title: ${apartment.title || 'Not specified'}
Address: ${apartment.address || 'Not specified'}
Price: ${apartment.price ? apartment.price + '€/month' : 'Not specified'}
Rooms: ${apartment.rooms || 'Not specified'}
Summary: ${apartment.descriptionSummary || 'Not specified'}`;

  try {
    const text = await chatCompletion({
      messages: [
        { role: 'system', content: systemInstruction },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.7, // Some creativity for natural flow
      responseSchema: messageSchema,
      schemaName: 'message',
    });

    const data = JSON.parse(text) as { en?: string; es?: string; notesEn?: string };
    return {
      en: (data.en || '').trim(),
      es: clampText((data.es || '').trim(), MESSAGE_MAX),
      notesEn: (data.notesEn || '').trim(),
    };
  } catch (err) {
    console.error('Error during letter generation via OpenRouter:', err);
    throw err;
  }
}
