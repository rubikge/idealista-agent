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
    console.log('Google Sheets API successfully initialized via GOOGLE_CREDENTIALS_JSON');
  } catch (err) {
    console.error('Error parsing GOOGLE_CREDENTIALS_JSON for Google Sheets, falling back to ADC:', err);
    auth = new google.auth.GoogleAuth({
      scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    });
  }
} else {
  auth = new google.auth.GoogleAuth({
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });
  console.log('Google Sheets API successfully initialized via Application Default Credentials');
}

export const sheets = google.sheets({ version: 'v4', auth });

/** Converts a column number (1-based) into standard A1-notation letters. */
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
 * Ensures that all required headers are present in the first row of the sheet.
 * Reads the actual headers row, appends missing columns to the end of the sheet
 * (without losing custom columns or existing data), and returns the current
 * list of headers in the order of the sheet's columns.
 */
async function ensureSheetHeaders(spreadsheetId: string): Promise<string[]> {
  let existing: string[] = [];
  console.log(`[Google Sheets] Checking headers for spreadsheet ${spreadsheetId}`);
  try {
    const response = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: '1:1',
    });
    existing = (response.data.values?.[0] ?? []).map((v) => String(v));
    console.log(`[Google Sheets] Existing headers read successfully. Count: ${existing.length}. Headers: ${existing.join(', ')}`);
  } catch (err: any) {
    console.error(`[Google Sheets] Failed to read header row: ${err.message || err}`, err);
    console.log('[Google Sheets] Assuming the sheet is empty, will initialize canonical headers');
  }

  const { headers, added } = ensureHeaders(existing);

  if (added.length > 0) {
    if (existing.length > 0) {
      console.warn(`[Google Sheets] WARNING: The following required columns are missing from the spreadsheet headers but have data: ${added.join(', ')}. Automatically appending them to the end of the sheet.`);
    } else {
      console.log(`[Google Sheets] Sheet is empty. Initializing all required headers: ${added.join(', ')}`);
    }

    const lastCol = colLetter(headers.length);
    try {
      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range: `A1:${lastCol}1`,
        valueInputOption: 'RAW',
        requestBody: {
          values: [headers],
        },
      });
      console.log(`[Google Sheets] Successfully updated headers range A1:${lastCol}1`);
    } catch (err: any) {
      console.error(`[Google Sheets] Failed to update header columns: ${err.message || err}`, err);
      throw err;
    }
  } else {
    console.log('[Google Sheets] All canonical headers are already present');
  }

  return headers;
}

/**
 * Appends apartment information to Google Sheets (header-aware: values
 * are mapped to columns according to their header names).
 */
export async function appendApartmentToSheet(
  spreadsheetId: string,
  apartment: ApartmentData
): Promise<string> {
  console.log(`[Google Sheets] Initiating append for apartment: "${apartment.title || 'Untitled'}" (${apartment.url || 'No URL'})`);
  console.log(`[Google Sheets] Target Spreadsheet ID: ${spreadsheetId}`);

  const headers = await ensureSheetHeaders(spreadsheetId);

  const currentDate = new Date().toLocaleDateString('en-US', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });

  const rowValue = buildSheetRowByHeaders(apartment, headers, currentDate);
  const lastCol = colLetter(headers.length);

  console.log(`[Google Sheets] Appending mapped row values:`, JSON.stringify(rowValue));

  try {
    const appendResponse = await sheets.spreadsheets.values.append({
      spreadsheetId,
      range: `A:${lastCol}`,
      valueInputOption: 'USER_ENTERED', // USER_ENTERED allows links to be clickable
      insertDataOption: 'INSERT_ROWS', // Ensure new rows are inserted
      requestBody: {
        values: [rowValue],
      },
    });

    const updatedRange = appendResponse.data.updates?.updatedRange;
    console.log(`[Google Sheets] Apartment successfully added to the sheet. Range: ${updatedRange}`);

    return updatedRange || `A:${lastCol}`;
  } catch (err: any) {
    console.error('[Google Sheets] Error adding row to Google Sheets:', err);
    throw new Error(`Failed to add record to Google Sheet. Check service account access permissions. Details: ${err.message}`);
  }
}

/**
 * Verifies if the bot has read and write permissions to the spreadsheet.
 * Performs a non-destructive read and write test on cell A1.
 */
export async function verifySpreadsheetAccess(
  spreadsheetId: string
): Promise<{ success: boolean; error?: string }> {
  console.log(`[Google Sheets] Verifying access for spreadsheet ID: ${spreadsheetId}`);
  try {
    // 1. Test read permission by getting cell A1
    console.log('[Google Sheets] Testing READ access by fetching cell A1...');
    const getRes = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: 'A1:A1',
    });

    const currentValue = getRes.data.values?.[0]?.[0] || '';
    console.log(`[Google Sheets] Read test successful. A1 value: "${currentValue}"`);

    // 2. Test write permission by updating cell A1 with its own value (non-destructive)
    console.log('[Google Sheets] Testing WRITE access by writing back to cell A1...');
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: 'A1:A1',
      valueInputOption: 'RAW',
      requestBody: {
        values: [[currentValue]],
      },
    });
    console.log('[Google Sheets] Write test successful. Non-destructive self-write succeeded.');

    // 3. Automatically pre-initialize headers immediately upon successful verification!
    console.log('[Google Sheets] Automatically pre-initializing canonical headers...');
    await ensureSheetHeaders(spreadsheetId);
    console.log('[Google Sheets] Canonical headers pre-initialized successfully.');

    return { success: true };
  } catch (err: any) {
    console.error(`[Google Sheets] Access verification failed for spreadsheet ${spreadsheetId}:`, err);
    return {
      success: false,
      error: err.message || String(err),
    };
  }
}
