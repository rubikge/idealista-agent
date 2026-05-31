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

const sheets = google.sheets({ version: 'v4', auth });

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
  try {
    const response = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: '1:1',
    });
    existing = (response.data.values?.[0] ?? []).map((v) => String(v));
  } catch (err) {
    console.error('Failed to read header row, assuming the sheet is empty:', err);
  }

  const { headers, added } = ensureHeaders(existing);

  if (added.length > 0) {
    console.log('Appending missing header columns:', added.join(', '));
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
 * Appends apartment information to Google Sheets (header-aware: values
 * are mapped to columns according to their header names).
 */
export async function appendApartmentToSheet(
  spreadsheetId: string,
  apartment: ApartmentData
): Promise<string> {
  const headers = await ensureSheetHeaders(spreadsheetId);

  const currentDate = new Date().toLocaleDateString('en-US', {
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
      valueInputOption: 'USER_ENTERED', // USER_ENTERED allows links to be clickable
      requestBody: {
        values: [rowValue],
      },
    });

    console.log('Apartment successfully added to the sheet. Range:', appendResponse.data.updates?.updatedRange);

    return appendResponse.data.updates?.updatedRange || `A:${lastCol}`;
  } catch (err: any) {
    console.error('Error adding row to Google Sheets:', err);
    throw new Error(`Failed to add record to Google Sheet. Check service account access permissions. Details: ${err.message}`);
  }
}
