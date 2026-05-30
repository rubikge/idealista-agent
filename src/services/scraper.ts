import { config } from '../config.js';

const FIRECRAWL_ENDPOINT = 'https://api.firecrawl.dev/v2/scrape';

/** Форма ответа Firecrawl, которая нас интересует. */
interface FirecrawlResponse {
  success?: boolean;
  data?: {
    markdown?: string;
    html?: string;
    metadata?: Record<string, unknown>;
  };
  error?: string;
}

/**
 * Чистая функция: вытаскивает полезный контент (markdown, иначе html) из ответа Firecrawl.
 * Возвращает null, если запрос неуспешен или контента нет.
 */
export function parseFirecrawlResponse(json: FirecrawlResponse | null | undefined): string | null {
  if (!json || json.success !== true || !json.data) {
    return null;
  }
  const content = json.data.markdown || json.data.html;
  if (!content || content.trim().length === 0) {
    return null;
  }
  return content;
}

/**
 * Скачивает страницу объявления Idealista через Firecrawl (https://www.firecrawl.dev),
 * который обходит защиту Imperva/Incapsula и возвращает чистый markdown.
 * Возвращает markdown-контент страницы или null при ошибке/блокировке.
 */
export async function fetchIdealistaPage(url: string): Promise<string | null> {
  // Проверяем, что ссылка действительно ведет на idealista.com
  if (!url.toLowerCase().includes('idealista.com')) {
    console.log('Предоставленная ссылка не является ссылкой на Idealista:', url);
    return null;
  }

  if (!config.firecrawlApiKey) {
    console.warn('FIRECRAWL_API_KEY не задан — невозможно скачать страницу через Firecrawl.');
    return null;
  }

  try {
    console.log(`Скачивание страницы через Firecrawl: ${url}`);

    const response = await fetch(FIRECRAWL_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.firecrawlApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        url,
        formats: ['markdown'],
        onlyMainContent: true,
      }),
      // Скрапинг Idealista через stealth-прокси Firecrawl занимает ~60с — даём запас.
      signal: AbortSignal.timeout(120000),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      console.warn(`Firecrawl вернул HTTP ${response.status}: ${errText.slice(0, 300)}`);
      return null;
    }

    const json = (await response.json()) as FirecrawlResponse;
    const content = parseFirecrawlResponse(json);

    if (!content) {
      console.warn('Firecrawl не вернул контент страницы:', json?.error || 'пустой ответ');
      return null;
    }

    console.log('Страница успешно скачана через Firecrawl.');
    return content;
  } catch (err: any) {
    console.warn(`Ошибка при скачивании страницы через Firecrawl: ${err.message}`);
    return null;
  }
}
