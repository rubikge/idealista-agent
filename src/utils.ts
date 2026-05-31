import { ApartmentData } from './types.js';

// Limits for profile fields and message lengths (characters)
export const IMPORTANT_FACTS_MAX = 200;
export const ADDITIONAL_INFO_MAX = 500;
export const MESSAGE_MAX = 300;

/**
 * Recursively cleans an arbitrary object, making it compatible with Firestore.
 *
 * Problem: Firestore does not accept `undefined`, `NaN`, `Infinity`,
 * or instances of classes (`Map`, `Set`, `Date`) inside nested objects —
 * they cause a "Property X contains an invalid nested entity" error.
 *
 * Transformation rules:
 *  - `undefined` → `null`
 *  - `NaN` / `±Infinity` → `null`
 *  - `Date` → ISO string (`toISOString()`)
 *  - `Map` → plain object (string keys, values cleaned recursively)
 *  - `Set` → array (elements cleaned recursively)
 *  - arrays and plain objects — processed recursively
 *  - other primitives (`string`, `boolean`, `number`, `null`) — unchanged
 *
 * The function does not mutate the input object.
 */
export function sanitizeForFirestore(value: unknown): unknown {
  // undefined → null
  if (value === undefined) return null;

  // null — leave as is
  if (value === null) return null;

  // Numbers: NaN and Infinity are incompatible with Firestore
  if (typeof value === 'number') {
    if (!isFinite(value)) return null;
    return value;
  }

  // Other primitives (string, boolean)
  if (typeof value !== 'object') return value;

  // Date → ISO string
  if (value instanceof Date) return value.toISOString();

  // Map → plain object
  if (value instanceof Map) {
    const result: Record<string, unknown> = {};
    for (const [k, v] of value) {
      result[String(k)] = sanitizeForFirestore(v);
    }
    return result;
  }

  // Set → array
  if (value instanceof Set) {
    return Array.from(value).map(sanitizeForFirestore);
  }

  // Array — recursive
  if (Array.isArray(value)) {
    return value.map(sanitizeForFirestore);
  }

  // Plain object — recursive by keys
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(value as object)) {
    result[key] = sanitizeForFirestore((value as Record<string, unknown>)[key]);
  }
  return result;
}

/**
 * Clamps text to `max` characters. Tries not to cut a word in the middle:
 * if cutting inside a word, it rolls back to the nearest preceding word boundary.
 * If there is only one word and it is longer than the limit, it cuts strictly.
 */
export function clampText(text: string, max: number): string {
  if (text.length <= max) return text;
  const hard = text.slice(0, max);
  // Cut in the middle of a word if the character at boundary and previous one are not spaces.
  const cutsWord = /\S/.test(text[max] ?? '') && /\S/.test(text[max - 1] ?? '');
  if (cutsWord) {
    const lastSpace = hard.search(/\s\S*$/);
    if (lastSpace > 0) return hard.slice(0, lastSpace).trimEnd();
  }
  return hard.trimEnd();
}

/**
 * Extracts Google Spreadsheet ID from a link (or from arbitrary text containing a link).
 * The sheet ID in Google Sheets is a sequence of 25+ characters after `/d/`.
 */
export function extractSpreadsheetId(input: string): string | null {
  const match = input.match(/\/d\/([a-zA-Z0-9-_]{25,})/);
  return match ? match[1] : null;
}

/**
 * Finds the first idealista link (any regional domain: .com/.es/.it/.pt)
 * inside arbitrary message text.
 */
export function findIdealistaUrl(text: string): string | null {
  const match = text.match(
    /https?:\/\/(?:www\.)?idealista\.[a-z]{2,3}\/[^\s]*/i
  );
  return match ? match[0] : null;
}

/**
 * Computes the price per square meter (rounded). Returns undefined
 * if there is insufficient data.
 */
export function computePricePerMeter(
  price?: number,
  area?: number
): number | undefined {
  if (!price || !area || area <= 0) return undefined;
  return Math.round(price / area);
}

// Canonical set of Google Sheet headers (order — for new sheets).
export const SHEET_HEADERS = [
  'Date Added',
  'Address / Area',
  'Price (€)',
  'Rooms',
  'Area (m²)',
  'Price per m² (€/m²)',
  'Floor',
  'Link',
  'Letter (EN)',
  'Letter (ES)',
  'Peculiarities / What to check',
  'Contact Status',
  'Comments',
] as const;

/**
 * Complements existing sheet headers with missing canonical columns
 * (added to the end). Pure function — network calls to Sheets remain outside.
 */
export function ensureHeaders(existing: string[]): {
  headers: string[];
  added: string[];
} {
  const headers = [...existing];
  const added: string[] = [];
  for (const h of SHEET_HEADERS) {
    if (!headers.includes(h)) {
      headers.push(h);
      added.push(h);
    }
  }
  return { headers, added };
}

/**
 * Maps apartment fields to values by header name. Unknown
 * (custom) columns receive an empty string.
 */
export function buildSheetRowByHeaders(
  apartment: ApartmentData,
  headers: string[],
  dateStr: string
): (string | number)[] {
  const pricePerMeter =
    computePricePerMeter(apartment.price, apartment.area) ??
    apartment.pricePerMeter ??
    '';

  const byHeader: Record<string, string | number> = {
    'Date Added': dateStr,
    'Address / Area': apartment.address || apartment.title || '',
    'Price (€)': apartment.price ?? '',
    'Rooms': apartment.rooms ?? '',
    'Area (m²)': apartment.area ?? '',
    'Price per m² (€/m²)': pricePerMeter,
    'Floor': apartment.floor || '',
    'Link': apartment.url || '',
    'Letter (EN)': apartment.draftedMessageEn || '',
    'Letter (ES)': apartment.draftedMessageEs || '',
    'Peculiarities / What to check': apartment.listingNotesEn || '',
    'Contact Status': 'Not Contacted',
    'Comments': apartment.notes || '',
  };

  return headers.map((h) => byHeader[h] ?? '');
}
