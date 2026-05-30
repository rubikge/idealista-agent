import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractSpreadsheetId,
  findIdealistaUrl,
  computePricePerMeter,
  buildSheetRow,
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

test('buildSheetRow формирует строку из 11 колонок в правильном порядке', () => {
  const apartment: ApartmentData = {
    url: 'https://www.idealista.com/inmueble/1/',
    title: 'Piso en Malasaña',
    address: 'Calle de Atocha, Madrid',
    price: 1400,
    rooms: 2,
    area: 75,
    floor: '3º exterior con ascensor',
    draftedMessage: 'Hola, buenas tardes...',
    notes: 'рядом метро',
  };
  const row = buildSheetRow(apartment, '2026-05-29');
  assert.deepEqual(row, [
    '2026-05-29',
    'Calle de Atocha, Madrid',
    1400,
    2,
    75,
    19,
    '3º exterior con ascensor',
    'https://www.idealista.com/inmueble/1/',
    'Hola, buenas tardes...',
    'Не связано',
    'рядом метро',
  ]);
});

test('buildSheetRow подставляет пустые строки для отсутствующих полей и title как адрес', () => {
  const apartment: ApartmentData = { title: 'Piso', price: 1000, area: 50 };
  const row = buildSheetRow(apartment, '2026-05-29');
  assert.deepEqual(row, [
    '2026-05-29',
    'Piso',
    1000,
    '',
    50,
    20,
    '',
    '',
    '',
    'Не связано',
    '',
  ]);
});
