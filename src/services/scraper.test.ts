import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFirecrawlResponse } from './scraper.js';

test('parseFirecrawlResponse returns markdown on successful response', () => {
  const json = {
    success: true,
    data: { markdown: '# Piso en alquiler\n\n1.200 €/mes', html: '<h1>...</h1>' },
  };
  assert.equal(parseFirecrawlResponse(json), '# Piso en alquiler\n\n1.200 €/mes');
});

test('parseFirecrawlResponse falls back to html if markdown is empty', () => {
  const json = { success: true, data: { html: '<h1>Piso</h1>' } };
  assert.equal(parseFirecrawlResponse(json), '<h1>Piso</h1>');
});

test('parseFirecrawlResponse returns null when success is false', () => {
  const json = { success: false, error: 'blocked', data: { markdown: 'x' } };
  assert.equal(parseFirecrawlResponse(json), null);
});

test('parseFirecrawlResponse returns null when data is missing', () => {
  assert.equal(parseFirecrawlResponse({ success: true }), null);
  assert.equal(parseFirecrawlResponse(null), null);
  assert.equal(parseFirecrawlResponse(undefined), null);
});

test('parseFirecrawlResponse returns null when content is empty', () => {
  assert.equal(parseFirecrawlResponse({ success: true, data: { markdown: '   ' } }), null);
});
