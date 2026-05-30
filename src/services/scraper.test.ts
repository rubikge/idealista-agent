import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFirecrawlResponse } from './scraper.js';

test('parseFirecrawlResponse возвращает markdown при успешном ответе', () => {
  const json = {
    success: true,
    data: { markdown: '# Piso en alquiler\n\n1.200 €/mes', html: '<h1>...</h1>' },
  };
  assert.equal(parseFirecrawlResponse(json), '# Piso en alquiler\n\n1.200 €/mes');
});

test('parseFirecrawlResponse падает обратно на html, если markdown пуст', () => {
  const json = { success: true, data: { html: '<h1>Piso</h1>' } };
  assert.equal(parseFirecrawlResponse(json), '<h1>Piso</h1>');
});

test('parseFirecrawlResponse возвращает null при success=false', () => {
  const json = { success: false, error: 'blocked', data: { markdown: 'x' } };
  assert.equal(parseFirecrawlResponse(json), null);
});

test('parseFirecrawlResponse возвращает null при отсутствии данных', () => {
  assert.equal(parseFirecrawlResponse({ success: true }), null);
  assert.equal(parseFirecrawlResponse(null), null);
  assert.equal(parseFirecrawlResponse(undefined), null);
});

test('parseFirecrawlResponse возвращает null при пустом контенте', () => {
  assert.equal(parseFirecrawlResponse({ success: true, data: { markdown: '   ' } }), null);
});
