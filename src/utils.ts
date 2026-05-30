import { ApartmentData } from './types.js';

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

/**
 * Преобразует данные о квартире в строку Google Таблицы (11 колонок)
 * согласно структуре из плана. Чистая функция — дату передаём аргументом.
 */
export function buildSheetRow(
  apartment: ApartmentData,
  dateStr: string
): (string | number)[] {
  const pricePerMeter =
    computePricePerMeter(apartment.price, apartment.area) ??
    apartment.pricePerMeter ??
    '';

  return [
    dateStr, // 1. Дата добавления
    apartment.address || apartment.title || '', // 2. Адрес / Район
    apartment.price ?? '', // 3. Цена
    apartment.rooms ?? '', // 4. Комнаты
    apartment.area ?? '', // 5. Площадь
    pricePerMeter, // 6. Цена за м²
    apartment.floor || '', // 7. Этаж
    apartment.url || '', // 8. Ссылка
    apartment.draftedMessage || '', // 9. Сопроводительное письмо
    'Не связано', // 10. Статус связи (дефолт)
    apartment.notes || '', // 11. Комментарии
  ];
}
