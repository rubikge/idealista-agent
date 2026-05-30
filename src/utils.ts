import { ApartmentData } from './types.js';

// Лимиты на длину полей профиля и письма (символы)
export const IMPORTANT_FACTS_MAX = 200;
export const ADDITIONAL_INFO_MAX = 500;
export const MESSAGE_MAX = 300;

/**
 * Обрезает текст до `max` символов. Старается не разрывать слово посередине:
 * если рубим внутри слова — откатывается к ближайшей предыдущей границе слова.
 * Если слово одно и длиннее лимита — рубит жёстко.
 */
export function clampText(text: string, max: number): string {
  if (text.length <= max) return text;
  const hard = text.slice(0, max);
  // Рубим посередине слова, если символ на границе и предыдущий — не пробелы.
  const cutsWord = /\S/.test(text[max] ?? '') && /\S/.test(text[max - 1] ?? '');
  if (cutsWord) {
    const lastSpace = hard.search(/\s\S*$/);
    if (lastSpace > 0) return hard.slice(0, lastSpace).trimEnd();
  }
  return hard.trimEnd();
}

/**
 * Извлекает ID Google Таблицы из ссылки (или из произвольного текста, содержащего ссылку).
 * ID таблицы в Google Sheets — это последовательность из 25+ символов после `/d/`.
 */
export function extractSpreadsheetId(input: string): string | null {
  const match = input.match(/\/d\/([a-zA-Z0-9-_]{25,})/);
  return match ? match[1] : null;
}

/**
 * Находит первую ссылку на idealista (любой региональный домен: .com/.es/.it/.pt)
 * внутри произвольного текста сообщения.
 */
export function findIdealistaUrl(text: string): string | null {
  const match = text.match(
    /https?:\/\/(?:www\.)?idealista\.[a-z]{2,3}\/[^\s]*/i
  );
  return match ? match[0] : null;
}

/**
 * Вычисляет цену за квадратный метр (округлённую). Возвращает undefined,
 * если данных недостаточно.
 */
export function computePricePerMeter(
  price?: number,
  area?: number
): number | undefined {
  if (!price || !area || area <= 0) return undefined;
  return Math.round(price / area);
}

// Канонический набор заголовков Google Таблицы (порядок — для новых таблиц).
export const SHEET_HEADERS = [
  'Дата добавления',
  'Адрес / Район',
  'Цена (€)',
  'Комнаты',
  'Площадь (м²)',
  'Цена за м² (€/м²)',
  'Этаж',
  'Ссылка',
  'Письмо (RU)',
  'Письмо (ES)',
  'На что обратить внимание',
  'Статус связи',
  'Комментарии',
] as const;

/**
 * Дополняет существующие заголовки таблицы недостающими каноническими колонками
 * (добавляются в конец). Чистая функция — сетевые вызовы Sheets остаются снаружи.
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
 * Сопоставляет поля квартиры значениям по имени заголовка. Неизвестные
 * (пользовательские) колонки получают пустую строку.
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
    'Дата добавления': dateStr,
    'Адрес / Район': apartment.address || apartment.title || '',
    'Цена (€)': apartment.price ?? '',
    'Комнаты': apartment.rooms ?? '',
    'Площадь (м²)': apartment.area ?? '',
    'Цена за м² (€/м²)': pricePerMeter,
    'Этаж': apartment.floor || '',
    'Ссылка': apartment.url || '',
    'Письмо (RU)': apartment.draftedMessageRu || '',
    'Письмо (ES)': apartment.draftedMessageEs || '',
    'На что обратить внимание': apartment.listingNotesRu || '',
    'Статус связи': 'Не связано',
    'Комментарии': apartment.notes || '',
  };

  return headers.map((h) => byHeader[h] ?? '');
}
