import test, { mock } from 'node:test';
import assert from 'node:assert';
import { appendApartmentToSheet, sheets } from './sheets.js';

test('appendApartmentToSheet appends row to google sheets with INSERT_ROWS', async (t) => {
  let appendCalled = false;
  let appendArgs: any;

  // Mock sheets object methods
  const getMock = mock.fn(async () => {
    return { data: { values: [['Date Added', 'Address / Area', 'Price (€)']] } };
  });
  const appendMock = mock.fn(async (args: any) => {
    appendCalled = true;
    appendArgs = args;
    return { data: { updates: { updatedRange: 'Sheet1!A2:C2' } } };
  });

  const updateMock = mock.fn(async () => {
    return { data: {} };
  });

  sheets.spreadsheets.values.get = getMock as any;
  sheets.spreadsheets.values.append = appendMock as any;
  sheets.spreadsheets.values.update = updateMock as any;

  const spreadsheetId = 'test-spreadsheet-id';
  const apartment = {
    title: 'Test Apartment',
    price: 1000,
    area: 50,
  };

  await appendApartmentToSheet(spreadsheetId, apartment);

  assert.strictEqual(appendCalled, true);
  assert.strictEqual(appendArgs.spreadsheetId, spreadsheetId);
  assert.strictEqual(appendArgs.valueInputOption, 'USER_ENTERED');
  assert.strictEqual(appendArgs.insertDataOption, 'INSERT_ROWS');
});
