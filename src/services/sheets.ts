import { google } from 'googleapis';
import { config } from '../config.js';
import { ApartmentData } from '../types.js';
import { buildSheetRow } from '../utils.js';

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

const HEADERS = [
  'Дата добавления',
  'Адрес / Район',
  'Цена (€)',
  'Комнаты',
  'Площадь (м²)',
  'Цена за м² (€/м²)',
  'Этаж',
  'Ссылка',
  'Сопроводительное письмо',
  'Статус связи',
  'Комментарии'
];

/**
 * Проверяет, пуста ли таблица, и записывает заголовки, если нужно
 */
async function ensureHeaders(spreadsheetId: string, sheetName: string = 'Sheet1'): Promise<void> {
  try {
    // Пытаемся прочитать первую строку
    const response = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: `${sheetName}!A1:K1`,
    });

    const values = response.data.values;
    if (!values || values.length === 0 || !values[0] || values[0].length === 0) {
      console.log('Таблица пуста. Записываем заголовки...');
      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range: `${sheetName}!A1:K1`,
        valueInputOption: 'RAW',
        requestBody: {
          values: [HEADERS],
        },
      });
    }
  } catch (err: any) {
    // Если Sheet1 не найден, пробуем без указания имени листа (по умолчанию первый лист)
    if (sheetName === 'Sheet1') {
      console.log('Sheet1 не найден, пробуем записать в дефолтный диапазон A1:K1...');
      try {
        const response = await sheets.spreadsheets.values.get({
          spreadsheetId,
          range: `A1:K1`,
        });
        if (!response.data.values) {
          await sheets.spreadsheets.values.update({
            spreadsheetId,
            range: `A1:K1`,
            valueInputOption: 'RAW',
            requestBody: {
              values: [HEADERS],
            },
          });
        }
      } catch (innerErr) {
        console.error('Не удалось инициализировать заголовки таблицы:', innerErr);
      }
    } else {
      console.error('Ошибка проверки заголовков:', err);
    }
  }
}

/**
 * Добавляет информацию о квартире в Google Таблицу
 */
export async function appendApartmentToSheet(
  spreadsheetId: string,
  apartment: ApartmentData
): Promise<string> {
  // Пытаемся сначала записать заголовки
  await ensureHeaders(spreadsheetId);

  const currentDate = new Date().toLocaleDateString('ru-RU', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });

  const rowValue = buildSheetRow(apartment, currentDate);

  try {
    const appendResponse = await sheets.spreadsheets.values.append({
      spreadsheetId,
      range: 'A:K',
      valueInputOption: 'USER_ENTERED', // USER_ENTERED позволяет ссылкам быть кликабельными
      requestBody: {
        values: [rowValue],
      },
    });

    console.log('Квартира успешно добавлена в таблицу. Диапазон:', appendResponse.data.updates?.updatedRange);
    
    // Возвращаем ссылку на строку, если это возможно вычислить, или просто подтверждение
    return appendResponse.data.updates?.updatedRange || 'A:K';
  } catch (err: any) {
    console.error('Ошибка добавления строки в Google Sheets:', err);
    throw new Error(`Не удалось добавить запись в Google Таблицу. Проверьте права доступа сервисного аккаунта. Детали: ${err.message}`);
  }
}
