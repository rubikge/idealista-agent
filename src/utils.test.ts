import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractSpreadsheetId,
  findIdealistaUrl,
  computePricePerMeter,
  clampText,
  ensureHeaders,
  buildSheetRowByHeaders,
  SHEET_HEADERS,
  sanitizeForFirestore,
} from './utils.js';
import { ApartmentData } from './types.js';

test('extractSpreadsheetId extracts ID from a standard URL', () => {
  const url =
    'https://docs.google.com/spreadsheets/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abc/edit#gid=0';
  assert.equal(
    extractSpreadsheetId(url),
    '1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abc'
  );
});

test('extractSpreadsheetId extracts ID from a URL without /edit', () => {
  const url =
    'https://docs.google.com/spreadsheets/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abc';
  assert.equal(
    extractSpreadsheetId(url),
    '1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abc'
  );
});

test('extractSpreadsheetId finds ID within arbitrary text', () => {
  const text =
    'here is my spreadsheet https://docs.google.com/spreadsheets/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abc/edit thanks';
  assert.equal(
    extractSpreadsheetId(text),
    '1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abc'
  );
});

test('extractSpreadsheetId returns null for garbage input', () => {
  assert.equal(extractSpreadsheetId('just some text without link'), null);
  assert.equal(extractSpreadsheetId('https://docs.google.com/spreadsheets/d/short'), null);
});

test('findIdealistaUrl finds idealista link in text', () => {
  const text =
    'Look at this apartment: https://www.idealista.com/inmueble/12345678/ what do you think?';
  assert.equal(
    findIdealistaUrl(text),
    'https://www.idealista.com/inmueble/12345678/'
  );
});

test('findIdealistaUrl supports regional domains (.it, .pt)', () => {
  assert.equal(
    findIdealistaUrl('https://www.idealista.it/immobile/99/'),
    'https://www.idealista.it/immobile/99/'
  );
});

test('findIdealistaUrl returns null if no idealista link is present', () => {
  assert.equal(findIdealistaUrl('https://www.fotocasa.es/foo'), null);
  assert.equal(findIdealistaUrl('ordinary text'), null);
});

test('computePricePerMeter calculates price per meter and rounds it', () => {
  assert.equal(computePricePerMeter(1400, 75), 19);
  assert.equal(computePricePerMeter(1000, 50), 20);
});

test('computePricePerMeter returns undefined when data is insufficient', () => {
  assert.equal(computePricePerMeter(undefined, 50), undefined);
  assert.equal(computePricePerMeter(1000, undefined), undefined);
  assert.equal(computePricePerMeter(1000, 0), undefined);
});

test('clampText does not touch text shorter than limit', () => {
  assert.equal(clampText('short', 50), 'short');
  assert.equal(clampText('exactly', 7), 'exactly');
});

test('clampText cuts at word boundary without breaking words', () => {
  const text = 'this is a rather long phrase that should be cut carefully';
  const out = clampText(text, 20);
  assert.ok(out.length <= 20);
  // should not end with a word cut in half
  assert.ok(text.startsWith(out));
  assert.ok(!/\S$/.test(text[out.length] ?? ' ') || text[out.length] === ' ');
  assert.equal(out, 'this is a rather');
});

test('clampText strictly cuts a single long word without spaces', () => {
  const out = clampText('aaaaaaaaaaaaaaaaaaaaaaaaa', 10);
  assert.equal(out, 'aaaaaaaaaa');
});

test('ensureHeaders returns full canonical set for empty spreadsheet', () => {
  const { headers, added } = ensureHeaders([]);
  assert.deepEqual(headers, [...SHEET_HEADERS]);
  assert.deepEqual(added, [...SHEET_HEADERS]);
});

test('ensureHeaders adds missing columns to the end, preserving existing ones', () => {
  const existing = ['Date Added', 'Price (€)', 'My Column'];
  const { headers, added } = ensureHeaders(existing);
  // existing are preserved at the beginning in their original order
  assert.deepEqual(headers.slice(0, 3), existing);
  // missing canonical ones are added to the end
  assert.ok(headers.includes('Letter (EN)'));
  assert.ok(headers.includes('Letter (ES)'));
  assert.ok(headers.includes('Peculiarities / What to check'));
  assert.ok(!added.includes('Date Added'));
  assert.ok(!added.includes('Price (€)'));
  assert.ok(added.includes('Letter (EN)'));
});

test('ensureHeaders adds nothing if all columns are present', () => {
  const { headers, added } = ensureHeaders([...SHEET_HEADERS]);
  assert.deepEqual(headers, [...SHEET_HEADERS]);
  assert.deepEqual(added, []);
});

test('buildSheetRowByHeaders maps fields by header names', () => {
  const apartment: ApartmentData = {
    url: 'https://www.idealista.com/inmueble/1/',
    title: 'Piso en Malasaña',
    address: 'Calle de Atocha, Madrid',
    price: 1400,
    rooms: 2,
    area: 75,
    floor: '3º exterior con ascensor',
    draftedMessageEn: 'Hello...',
    draftedMessageEs: 'Hola, buenas tardes...',
    listingNotesEn: 'Clarify deposit details',
    notes: 'near metro station',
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
    'Hello...',
    'Hola, buenas tardes...',
    'Clarify deposit details',
    'Not Contacted',
    'near metro station',
  ]);
});

test('buildSheetRowByHeaders respects header order and puts empty strings for unknown headers', () => {
  const apartment: ApartmentData = { title: 'Piso', price: 1000, area: 50 };
  const headers = ['Price (€)', 'Address / Area', 'My Column', 'Area (m²)'];
  const row = buildSheetRowByHeaders(apartment, headers, '2026-05-29');
  assert.deepEqual(row, [1000, 'Piso', '', 50]);
});

// ─── sanitizeForFirestore ────────────────────────────────────────────────────

describe('sanitizeForFirestore', () => {
  test('passes primitives unchanged', () => {
    assert.equal(sanitizeForFirestore(42), 42);
    assert.equal(sanitizeForFirestore('hello'), 'hello');
    assert.equal(sanitizeForFirestore(true), true);
    assert.equal(sanitizeForFirestore(null), null);
  });

  test('replaces undefined with null', () => {
    assert.equal(sanitizeForFirestore(undefined), null);
  });

  test('replaces NaN with null', () => {
    assert.equal(sanitizeForFirestore(NaN), null);
  });

  test('replaces Infinity with null', () => {
    assert.equal(sanitizeForFirestore(Infinity), null);
    assert.equal(sanitizeForFirestore(-Infinity), null);
  });

  test('converts Date to ISO string', () => {
    const d = new Date('2024-01-15T12:00:00.000Z');
    assert.equal(sanitizeForFirestore(d), '2024-01-15T12:00:00.000Z');
  });

  test('converts Map to plain object', () => {
    const m = new Map([['a', 1], ['b', 2]]);
    assert.deepEqual(sanitizeForFirestore(m), { a: 1, b: 2 });
  });

  test('converts Set to array', () => {
    const s = new Set([1, 2, 3]);
    assert.deepEqual(sanitizeForFirestore(s), [1, 2, 3]);
  });

  test('recursively cleans nested objects', () => {
    const input = {
      name: 'test',
      nested: {
        value: undefined,
        num: NaN,
        date: new Date('2024-01-01T00:00:00.000Z'),
      },
    };
    const result = sanitizeForFirestore(input);
    assert.deepEqual(result, {
      name: 'test',
      nested: {
        value: null,
        num: null,
        date: '2024-01-01T00:00:00.000Z',
      },
    });
  });

  test('recursively cleans arrays', () => {
    const input = [undefined, 1, NaN, 'ok', null];
    assert.deepEqual(sanitizeForFirestore(input), [null, 1, null, 'ok', null]);
  });

  test('correctly processes the state structure of the conversations plugin', () => {
    const conversationState = {
      setupProfile: {
        interrupts: [
          { kind: 'wait', type: 'message:text', extra: undefined },
        ],
        args: [{ score: NaN, meta: null }],
        cursor: 3,
      },
    };
    const result = sanitizeForFirestore(conversationState) as any;
    assert.equal(result.setupProfile.cursor, 3);
    assert.equal(result.setupProfile.interrupts[0].kind, 'wait');
    assert.equal(result.setupProfile.interrupts[0].extra, null);
    assert.equal(result.setupProfile.args[0].score, null);
    assert.equal(result.setupProfile.args[0].meta, null);
  });

  test('does not mutate the original object', () => {
    const original = { a: undefined, b: { c: NaN } };
    sanitizeForFirestore(original);
    assert.equal(original.a, undefined);
    assert.ok(Number.isNaN((original.b as any).c));
  });
});
