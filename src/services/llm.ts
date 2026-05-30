import { config } from '../config.js';
import { ApartmentData, UserProfile } from '../types.js';

if (!config.openRouterApiKey) {
  throw new Error('OPENROUTER_API_KEY must be specified in environment variables.');
}

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const MODEL_NAME = 'google/gemini-3.5-flash';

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
}): Promise<string> {
  const body: any = {
    model: MODEL_NAME,
    messages: opts.messages,
    temperature: opts.temperature,
  };

  if (opts.responseSchema) {
    body.response_format = {
      type: 'json_schema',
      json_schema: {
        name: 'apartment',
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

/**
 * Генерирует персонализированное сопроводительное письмо на испанском языке
 */
export async function generateApplicationMessage(
  profile: UserProfile,
  apartment: ApartmentData
): Promise<string> {
  const systemInstruction = `
You are a helpful, professional Spanish translation and real estate communication assistant.
Your task is to draft a polite, warm, and highly persuasive application message (in Spanish) to a landlord or real estate agent on idealista.com.
The message should make an outstanding first impression, displaying stability and politeness.

Use the provided tenant profile and match it with the apartment details.
Here are the strict rules for the Spanish letter:
1. Tone must be formal yet warm and enthusiastic (idiomatic Castilian Spanish).
2. Address the recipient politely (e.g. 'Hola, buenas tardes,' or 'Estimado/a señor/a,').
3. Clearly state that you are interested in the apartment (refer to its location/features if available, e.g., 'el piso en ${apartment.address || apartment.title || 'su anuncio'}').
4. Introduce the tenants in a very positive light. Highlighting stable employment like 'contrato indefinido' (permanent contract) is critical for Spanish landlords! Show financial capability politely.
5. If the user profile states there are no pets, mention it positively ('no tenemos mascotas'). If there are pets, present them as well-behaved and clean, or state it gently.
6. Mention the preferred move-in date if specified.
7. Express strong interest and request a viewing ('agradeceríamos mucho la oportunidad de realizar una visita').
8. Keep it concise (3-4 short paragraphs, easy to read on a mobile screen).
9. Output ONLY the final letter in Spanish. Do NOT include any intro, outro, explanations, markdown formatting (like backticks or asterisks) or English text. Just the raw message.
`;

  const userPrompt = `
=== ПРОФИЛЬ АРЕНДАТОРА ===
Количество проживающих: ${profile.tenantsCount || 'Не указано'}
Отношения/Кто проживает: ${profile.relationship || 'Не указано'}
Работа / Контракты: ${profile.employment || 'Не указано'}
Доход: ${profile.income || 'Не указано'}
Домашние животные: ${profile.pets || 'Нет'}
Дата заселения: ${profile.moveInDate || 'Как можно скорее'}
Дополнительная информация: ${profile.additionalInfo || 'Нет'}

=== ДАННЫЕ КВАРТИРЫ ===
Название: ${apartment.title || 'Не указано'}
Адрес: ${apartment.address || 'Не указано'}
Цена: ${apartment.price ? apartment.price + '€/мес' : 'Не указано'}
Комнаты: ${apartment.rooms || 'Не указано'}
Саммари квартиры: ${apartment.descriptionSummary || 'Не указано'}
`;

  try {
    const text = await chatCompletion({
      messages: [
        { role: 'system', content: systemInstruction },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.7, // Немного креативности для естественности слога
    });

    return text.trim();
  } catch (err) {
    console.error('Ошибка при генерации письма через OpenRouter:', err);
    throw err;
  }
}
