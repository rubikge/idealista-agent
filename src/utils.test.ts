import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractSpreadsheetId,
  findIdealistaUrl,
  computePricePerMeter,
  clampText,
  ensureHeaders,
  buildSheetRowByHeaders,
  SHEET_HEADERS,
} from './utils.js';
import { ApartmentData } from './types.js';

test('extractSpreadsheetId извлекает ID из стандартной ссылки', () => {
  const url =
    'https://docs.google.com/spreadsheets/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abc/edit#gid=0';
  assert.equal(
    extractSpreadsheetId(url),
    '1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abc'
  );
});

test('extractSpreadsheetId извлекает ID из ссылки без /edit', () => {
  const url =
    'https://docs.google.com/spreadsheets/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abc';
  assert.equal(
    extractSpreadsheetId(url),
    '1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abc'
  );
});

test('extractSpreadsheetId находит ID внутри произвольного текста', () => {
  const text =
    'вот моя таблица https://docs.google.com/spreadsheets/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abc/edit спасибо';
  assert.equal(
    extractSpreadsheetId(text),
    '1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abc'
  );
});

test('extractSpreadsheetId возвращает null для мусора', () => {
  assert.equal(extractSpreadsheetId('просто текст без ссылки'), null);
  assert.equal(extractSpreadsheetId('https://docs.google.com/spreadsheets/d/short'), null);
});

test('findIdealistaUrl находит ссылку idealista в тексте', () => {
  const text =
    'Смотри какая квартира: https://www.idealista.com/inmueble/12345678/ как тебе?';
  assert.equal(
    findIdealistaUrl(text),
    'https://www.idealista.com/inmueble/12345678/'
  );
});

test('findIdealistaUrl поддерживает региональные домены (.it, .pt)', () => {
  assert.equal(
    findIdealistaUrl('https://www.idealista.it/immobile/99/'),
    'https://www.idealista.it/immobile/99/'
  );
});

test('findIdealistaUrl возвращает null если idealista-ссылки нет', () => {
  assert.equal(findIdealistaUrl('https://www.fotocasa.es/foo'), null);
  assert.equal(findIdealistaUrl('обычный текст'), null);
});

test('computePricePerMeter считает цену за метр и округляет', () => {
  assert.equal(computePricePerMeter(1400, 75), 19);
  assert.equal(computePricePerMeter(1000, 50), 20);
});

test('computePricePerMeter возвращает undefined при нехватке данных', () => {
  assert.equal(computePricePerMeter(undefined, 50), undefined);
  assert.equal(computePricePerMeter(1000, undefined), undefined);
  assert.equal(computePricePerMeter(1000, 0), undefined);
});

test('clampText не трогает текст короче лимита', () => {
  assert.equal(clampText('короткий', 50), 'короткий');
  assert.equal(clampText('ровно', 5), 'ровно');
});

test('clampText обрезает по границе слова, не разрывая слово', () => {
  const text = 'это довольно длинная фраза которую надо обрезать аккуратно';
  const out = clampText(text, 20);
  assert.ok(out.length <= 20);
  // не должно заканчиваться обрезанным посередине словом
  assert.ok(text.startsWith(out));
  assert.ok(!/\S$/.test(text[out.length] ?? ' ') || text[out.length] === ' ');
  assert.equal(out, 'это довольно длинная');
});

test('clampText жёстко рубит одно длинное слово без пробелов', () => {
  const out = clampText('aaaaaaaaaaaaaaaaaaaaaaaaa', 10);
  assert.equal(out, 'aaaaaaaaaa');
});

test('ensureHeaders возвращает полный канонический набор для пустой таблицы', () => {
  const { headers, added } = ensureHeaders([]);
  assert.deepEqual(headers, [...SHEET_HEADERS]);
  assert.deepEqual(added, [...SHEET_HEADERS]);
});

test('ensureHeaders добавляет недостающие колонки в конец, сохраняя существующие', () => {
  const existing = ['Дата добавления', 'Цена (€)', 'Моя колонка'];
  const { headers, added } = ensureHeaders(existing);
  // существующие сохранены в начале и в исходном порядке
  assert.deepEqual(headers.slice(0, 3), existing);
  // недостающие канонические добавлены в конец
  assert.ok(headers.includes('Письмо (RU)'));
  assert.ok(headers.includes('Письмо (ES)'));
  assert.ok(headers.includes('На что обратить внимание'));
  assert.ok(!added.includes('Дата добавления'));
  assert.ok(!added.includes('Цена (€)'));
  assert.ok(added.includes('Письмо (RU)'));
});

test('ensureHeaders ничего не добавляет, если все колонки на месте', () => {
  const { headers, added } = ensureHeaders([...SHEET_HEADERS]);
  assert.deepEqual(headers, [...SHEET_HEADERS]);
  assert.deepEqual(added, []);
});

test('buildSheetRowByHeaders маппит поля по именам заголовков', () => {
  const apartment: ApartmentData = {
    url: 'https://www.idealista.com/inmueble/1/',
    title: 'Piso en Malasaña',
    address: 'Calle de Atocha, Madrid',
    price: 1400,
    rooms: 2,
    area: 75,
    floor: '3º exterior con ascensor',
    draftedMessageRu: 'Здравствуйте...',
    draftedMessageEs: 'Hola, buenas tardes...',
    listingNotesRu: 'Уточнить про депозит',
    notes: 'рядом метро',
  };
  const row = buildSheetRowByHeaders(apartment, [...SHEET_HEADERS], '2026-05-29');
  assert.deepEqual(row, [
    '2026-05-29',
    'Calle de Atocha, Madrid',
    1400,
    2,
    75,
    19,
    '3º exterior con ascensor',
    'https://www.idealista.com/inmueble/1/',
    'Здравствуйте...',
    'Hola, buenas tardes...',
    'Уточнить про депозит',
    'Не связано',
    'рядом метро',
  ]);
});

test('buildSheetRowByHeaders уважает порядок заголовков и пустые для неизвестных', () => {
  const apartment: ApartmentData = { title: 'Piso', price: 1000, area: 50 };
  const headers = ['Цена (€)', 'Адрес / Район', 'Моя колонка', 'Площадь (м²)'];
  const row = buildSheetRowByHeaders(apartment, headers, '2026-05-29');
  assert.deepEqual(row, [1000, 'Piso', '', 50]);
});
