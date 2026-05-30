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
// Текстовые задачи (извлечение данных, суммаризация текста, генерация письма).
const MODEL_NAME = 'google/gemini-3.5-flash';
// Обработка голоса (audio-input через chat completions). Используем Gemini, а не
// openai/gpt-audio-mini: последний принимает только wav/mp3, тогда как голосовые
// Telegram приходят в ogg/opus. Gemini нативно принимает ogg/opus (проверено
// эмпирически), поэтому один вызов = распознавание + перевод + суммаризация без
// транскодирования (ffmpeg на Cloud Run не нужен).
const AUDIO_MODEL = 'google/gemini-3.5-flash';

// Схема JSON для извлечения данных о квартире
const apartmentSchema = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'Заголовок объявления (например, "Piso en alquiler en calle de Atocha")' },
    address: { type: 'string', description: 'Адрес или район (например, "Malasaña, Madrid" или "Calle de Atocha")' },
    price: { type: 'integer', description: 'Стоимость аренды в евро в месяц (только число)' },
    rooms: { type: 'integer', description: 'Количество комнат или спален (dormitorios)' },
    area: { type: 'integer', description: 'Площадь квартиры в квадратных метрах (только число)' },
    floor: { type: 'string', description: 'Этаж и особенности (например, "3º exterior con ascensor", "Bajo", "1ª planta")' },
    descriptionSummary: { type: 'string', description: 'Краткое емкое саммари квартиры на РУССКОМ языке (1-2 предложения): главные плюсы и минусы, состояние ремонта.' }
  },
  required: ['price', 'area']
};

// Схема профиля: два блока на английском.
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

// Схема двуязычного письма + заметок по объявлению.
const messageSchema = {
  type: 'object',
  properties: {
    ru: { type: 'string', description: 'The application letter in Russian (for the user).' },
    es: { type: 'string', description: 'The application letter in Spanish (for the landlord), max 300 characters.' },
    notesRu: { type: 'string', description: 'Notes about the listing in Russian: peculiarities, what to pay attention to, questions to ask the landlord.' },
  },
  required: ['ru', 'es', 'notesRu'],
};

type ChatMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string | any[];
};

/**
 * Низкоуровневый вызов OpenRouter (OpenAI-совместимый chat completions API).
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
    throw new Error(`OpenRouter вернул ошибку ${response.status}: ${errText}`);
  }

  const json = (await response.json()) as any;
  const content = json?.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error('OpenRouter вернул пустой ответ.');
  }
  return content as string;
}

/**
 * Извлекает структурированные данные о квартире из текста или изображения (скриншота)
 */
export async function extractApartmentData(
  input: { text?: string; imageBuffer?: Buffer; mimeType?: string }
): Promise<ApartmentData> {
  const userPrompt = 'Извлеки структурированную информацию о квартире из предоставленных данных на испанском/английском языке. Заполни все поля схемы. Поле descriptionSummary должно быть на РУССКОМ языке.';

  let messages: ChatMessage[];

  if (input.text) {
    messages = [
      { role: 'user', content: userPrompt + '\n\nТекст объявления:\n' + input.text },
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
    throw new Error('Необходимо предоставить либо текст, либо изображение для распознавания.');
  }

  try {
    const text = await chatCompletion({
      messages,
      temperature: 0.1, // Низкая креативность для точного извлечения фактов
      responseSchema: apartmentSchema,
      schemaName: 'apartment',
    });

    const data = JSON.parse(text) as ApartmentData;

    // Автоматически рассчитываем цену за кв. метр, если есть цена и площадь
    if (data.price && data.area) {
      data.pricePerMeter = Math.round(data.price / data.area);
    }

    return data;
  } catch (err) {
    console.error('Ошибка при извлечении данных через OpenRouter:', err);
    throw err;
  }
}

// Инструкция-ядро для суммаризации профиля (общая для текста и голоса).
const PROFILE_SUMMARY_INSTRUCTION = `You process a rental applicant's free-form description of themselves for use on idealista.com (Spain).
Your task:
1. If the input is not in English, translate it to English.
2. Produce "importantFacts": the most decisive facts for a Spanish landlord — stable employment (especially "contrato indefinido"), income, who will live in the flat, pets, desired move-in date. Maximum 200 characters.
3. Produce "additionalInfo": any other useful context (cleanliness, non-smoking, references, bank statements, length of stay, etc.). Maximum 500 characters.
Be concise and factual. Do not invent facts that were not provided. Output strictly via the JSON schema.`;

/** Разбирает JSON ответа суммаризации профиля и обрезает поля под лимиты. */
function parseProfileResult(raw: string): { importantFacts: string; additionalInfo: string } {
  const data = JSON.parse(raw) as { importantFacts?: string; additionalInfo?: string };
  return {
    importantFacts: clampText((data.importantFacts || '').trim(), IMPORTANT_FACTS_MAX),
    additionalInfo: clampText((data.additionalInfo || '').trim(), ADDITIONAL_INFO_MAX),
  };
}

/**
 * Суммаризация ТЕКСТОВОГО ввода профиля: перевод на английский + два блока.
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
 * Обработка ГОЛОСОВОГО ввода профиля: один вызов аудио-модели совмещает
 * распознавание речи + перевод на английский + суммаризацию в два блока.
 * `format` — формат аудио (`ogg` для голосовых Telegram, иначе по расширению).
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
 * Генерирует двуязычное сопроводительное письмо (RU + ES) и заметки по объявлению (RU).
 */
export async function generateApplicationMessage(
  profile: UserProfile,
  apartment: ApartmentData
): Promise<{ ru: string; es: string; notesRu: string }> {
  const systemInstruction = `You are a professional real-estate communication assistant helping a tenant apply for a flat on idealista.com (Spain).
You write a polite, warm, genuinely interested application message to the landlord/agent, and notes about the listing for the tenant.

Rules:
1. The Spanish letter ("es") MUST be at most ${MESSAGE_MAX} characters. The Russian letter ("ru") has no length limit — it conveys the same meaning for the tenant.
2. The Spanish letter must use idiomatic, polite Castilian Spanish, address the recipient politely, state interest in this specific flat, and request a viewing.
3. You MUST incorporate the tenant's "important facts" into the letter (especially stable employment / contrato indefinido, income, who lives there, pets, move-in date).
4. From "additional info", pick and weave in whatever is relevant to THIS specific flat (based on its description summary / address / price). Do not dump everything — choose what fits.
5. "ru" and "es" must carry the same meaning (ru is the Russian version for the tenant, es is the Spanish version to send to the landlord).
6. "notesRu" (in Russian): notes about the listing for the tenant — peculiarities of the listing, what to pay attention to, and which questions to ask the landlord.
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
      temperature: 0.7, // Немного креативности для естественности слога
      responseSchema: messageSchema,
      schemaName: 'message',
    });

    const data = JSON.parse(text) as { ru?: string; es?: string; notesRu?: string };
    return {
      ru: (data.ru || '').trim(),
      es: clampText((data.es || '').trim(), MESSAGE_MAX),
      notesRu: (data.notesRu || '').trim(),
    };
  } catch (err) {
    console.error('Ошибка при генерации письма через OpenRouter:', err);
    throw err;
  }
}
