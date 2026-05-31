import { config } from '../config.js';

const FIRECRAWL_ENDPOINT = 'https://api.firecrawl.dev/v2/scrape';

/** Structure of the Firecrawl response that we are interested in. */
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
 * Pure function: extracts useful content (markdown, otherwise html) from the Firecrawl response.
 * Returns null if the request is unsuccessful or there is no content.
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
 * Downloads the Idealista listing page via Firecrawl (https://www.firecrawl.dev),
 * which bypasses Imperva/Incapsula protection and returns clean markdown.
 * Returns the markdown content of the page or null upon error/blocking.
 */
export async function fetchIdealistaPage(url: string): Promise<string | null> {
  // Verify that the link actually points to idealista.com
  if (!url.toLowerCase().includes('idealista.com')) {
    console.log('Provided link is not an Idealista link:', url);
    return null;
  }

  if (!config.firecrawlApiKey) {
    console.warn('FIRECRAWL_API_KEY is not set — unable to download the page via Firecrawl.');
    return null;
  }

  try {
    console.log(`Downloading page via Firecrawl: ${url}`);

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
      // Scraping Idealista via Firecrawl stealth proxies takes ~60s — giving a safety margin.
      signal: AbortSignal.timeout(120000),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      console.warn(`Firecrawl returned HTTP ${response.status}: ${errText.slice(0, 300)}`);
      return null;
    }

    const json = (await response.json()) as FirecrawlResponse;
    const content = parseFirecrawlResponse(json);

    if (!content) {
      console.warn('Firecrawl did not return page content:', json?.error || 'empty response');
      return null;
    }

    console.log('Page successfully downloaded via Firecrawl.');
    return content;
  } catch (err: any) {
    console.warn(`Error downloading page via Firecrawl: ${err.message}`);
    return null;
  }
}
