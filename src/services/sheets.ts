import { google } from 'googleapis';
import { config } from '../config.js';
import { ApartmentData } from '../types.js';
import { buildSheetRowByHeaders, ensureHeaders } from '../utils.js';

let auth: any;

if (config.googleCredentialsJson) {
  try {
    const creds = JSON.parse(config.googleCredentialsJson);
    auth = new google.auth.GoogleAuth({
      credentials: creds,
      scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    });
    console.log('Google Sheets API инициализирован через GOOGLE_CREDENTIALS_JSON');
  } catch (err) {
    console.error('Ошибка парсинга GOOGLE_CREDENTIALS_JSON для Google Sheets, откат на ADC:', err);
    auth = new google.auth.GoogleAuth({
      scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    });
  }
} else {
  auth = new google.auth.GoogleAuth({
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });
  console.log('Google Sheets API инициализирован через Application Default Credentials');
}

const sheets = google.sheets({ version: 'v4', auth });

/** Переводит номер колонки (1-based) в букву(ы) A1-нотации. */
function colLetter(n: number): string {
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/**
 * Гарантирует, что в первой строке таблицы присутствуют все нужные заголовки.
 * Читает фактическую строку заголовков, до-создаёт недостающие колонки в конец
 * (не теряя пользовательские колонки и существующие данные) и возвращает
 * актуальный список заголовков в порядке колонок листа.
 */
async function ensureSheetHeaders(spreadsheetId: string): Promise<string[]> {
  let existing: string[] = [];
  try {
    const response = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: '1:1',
    });
    existing = (response.data.values?.[0] ?? []).map((v) => String(v));
  } catch (err) {
    console.error('Не удалось прочитать строку заголовков, считаем таблицу пустой:', err);
  }

  const { headers, added } = ensureHeaders(existing);

  if (added.length > 0) {
    console.log('До-создаём недостающие колонки заголовков:', added.join(', '));
    const lastCol = colLetter(headers.length);
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: `A1:${lastCol}1`,
      valueInputOption: 'RAW',
      requestBody: {
        values: [headers],
      },
    });
  }

  return headers;
}

/**
 * Добавляет информацию о квартире в Google Таблицу (header-aware: значения
 * раскладываются по колонкам согласно их заголовкам).
 */
export async function appendApartmentToSheet(
  spreadsheetId: string,
  apartment: ApartmentData
): Promise<string> {
  const headers = await ensureSheetHeaders(spreadsheetId);

  const currentDate = new Date().toLocaleDateString('ru-RU', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });

  const rowValue = buildSheetRowByHeaders(apartment, headers, currentDate);
  const lastCol = colLetter(headers.length);

  try {
    const appendResponse = await sheets.spreadsheets.values.append({
      spreadsheetId,
      range: `A:${lastCol}`,
      valueInputOption: 'USER_ENTERED', // USER_ENTERED позволяет ссылкам быть кликабельными
      requestBody: {
        values: [rowValue],
      },
    });

    console.log('Квартира успешно добавлена в таблицу. Диапазон:', appendResponse.data.updates?.updatedRange);

    return appendResponse.data.updates?.updatedRange || `A:${lastCol}`;
  } catch (err: any) {
    console.error('Ошибка добавления строки в Google Sheets:', err);
    throw new Error(`Не удалось добавить запись в Google Таблицу. Проверьте права доступа сервисного аккаунта. Детали: ${err.message}`);
  }
}
