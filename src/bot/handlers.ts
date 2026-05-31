import { Bot } from 'grammy';
import { MyContext, ApartmentData, UserDoc } from '../types.js';
import {
  findIdealistaUrl,
  clampText,
  IMPORTANT_FACTS_MAX,
  ADDITIONAL_INFO_MAX,
} from '../utils.js';
import { fetchIdealistaPage } from '../services/scraper.js';
import { extractApartmentData, generateApplicationMessage } from '../services/llm.js';
import { appendApartmentToSheet, verifySpreadsheetAccess } from '../services/sheets.js';
import { downloadTelegramFile } from '../services/telegram.js';
import { config } from '../config.js';
import {
  getUserDoc,
  saveUserProfile,
  setPendingApartment,
  clearPendingApartment,
  setUserSession,
} from '../services/firestore.js';
import {
  CB,
  PROFILE_CB,
  apartmentConfirmKeyboard,
  profileMenuKeyboard,
} from './menu.js';

const PROFILE_CONVERSATION = 'setupProfile';

/** Formats a card with recognized apartment data. */
function formatApartmentCard(apt: ApartmentData): string {
  const lines = ['🏠 *Recognized Apartment Data:*', ''];
  if (apt.title) lines.push(`*Listing:* ${apt.title}`);
  if (apt.address) lines.push(`*Address / Area:* ${apt.address}`);
  if (apt.price) lines.push(`*Price:* ${apt.price} €/month`);
  if (apt.rooms) lines.push(`*Rooms:* ${apt.rooms}`);
  if (apt.area) lines.push(`*Area:* ${apt.area} m²`);
  if (apt.pricePerMeter) lines.push(`*Price per m²:* ${apt.pricePerMeter} €/m²`);
  if (apt.floor) lines.push(`*Floor:* ${apt.floor}`);
  if (apt.descriptionSummary) lines.push('', `_${apt.descriptionSummary}_`);
  if (apt.notes) lines.push('', `📝 *Comment:* ${apt.notes}`);
  return lines.join('\n');
}

/** Formats a block with bilingual letter drafts and listing notes. */
function formatDraftMessage(apt: ApartmentData): string {
  const lines = ['✉️ Letter Drafts', ''];
  if (apt.draftedMessageEn) lines.push(`🇬🇧 ${apt.draftedMessageEn}`, '');
  if (apt.draftedMessageEs) lines.push(`🇪🇸 ${apt.draftedMessageEs}`, '');
  if (apt.listingNotesEn) lines.push('🔎 Peculiarities / What to check:', apt.listingNotesEn);
  return lines.join('\n').trim();
}

/**
 * Checks that the profile is configured in the new format (contains important facts) and
 * a sheet is linked. Old profiles (7 fields, no importantFacts) are considered incomplete.
 */
function requireProfile(userDoc: UserDoc | null): userDoc is UserDoc {
  return !!(
    userDoc &&
    userDoc.profile &&
    userDoc.profile.importantFacts &&
    userDoc.spreadsheetId
  );
}

/**
 * Runs a long operation in the background without blocking the Telegram webhook response.
 * Idealista scraping via Firecrawl takes ~1 minute — if we wait for it synchronously inside
 * the handler, the webhook will timeout and Telegram will infinitely retry the same update.
 * Therefore, we respond to Telegram immediately and finish the work separately (requires
 * CPU-always-allocated on Cloud Run).
 */
function runInBackground(label: string, fn: () => Promise<void>): void {
  fn().catch((err) => {
    console.error(`Background task "${label}" failed:`, err);
  });
}

/**
 * General listing processing pipeline: extract data -> generate letters ->
 * save to pending confirmation state -> show card with inline buttons.
 */
async function processListing(
  ctx: MyContext,
  chatId: number,
  userDoc: UserDoc,
  input: { text?: string; imageBuffer?: Buffer; mimeType?: string; url?: string },
  existingNotes?: string
): Promise<void> {
  const status = await ctx.reply('🔎 Recognizing listing and drafting application letters, this may take up to a minute...');

  try {
    // If the input is only a link, we first download the page content via Firecrawl.
    let listingInput = input;
    if (input.url && !input.text && !input.imageBuffer) {
      const pageContent = await fetchIdealistaPage(input.url);
      if (!pageContent) {
        await ctx.api.deleteMessage(chatId, status.message_id).catch(() => {});
        await ctx.reply(
          '⚠️ Failed to load the listing page.\n\nPlease send a *screenshot* of the listing or *copy and send the text* of the listing — I will recognize them.',
          { parse_mode: 'Markdown' }
        );
        return;
      }
      // Firecrawl returns clean markdown; slice to fit Gemini limits.
      listingInput = { text: pageContent.slice(0, 100_000), url: input.url };
    }

    const apartment = await extractApartmentData(listingInput);
    if (input.url) apartment.url = input.url;
    if (existingNotes) apartment.notes = existingNotes;

    const { en, es, notesEn } = await generateApplicationMessage(userDoc.profile!, apartment);
    apartment.draftedMessageEn = en;
    apartment.draftedMessageEs = es;
    apartment.listingNotesEn = notesEn;

    await setPendingApartment(chatId, apartment);

    // Delete status message
    await ctx.api.deleteMessage(chatId, status.message_id).catch(() => {});

    await ctx.reply(formatApartmentCard(apartment), { parse_mode: 'Markdown' });
    await ctx.reply(formatDraftMessage(apartment), {
      reply_markup: apartmentConfirmKeyboard(),
    });
  } catch (err: any) {
    console.error('Error processing listing:', err);
    await ctx.api.deleteMessage(chatId, status.message_id).catch(() => {});
    await ctx.reply(
      '❌ Failed to recognize the listing. Try sending a clearer screenshot or the copied text of the listing.'
    );
  }
}

/** Registers all handlers for commands, messages, and callbacks. */
export function registerHandlers(bot: Bot<MyContext>): void {
  // /start
  bot.command('start', async (ctx) => {
    const chatId = ctx.chat.id;
    const userDoc = await getUserDoc(chatId);
    if (requireProfile(userDoc)) {
      await ctx.reply(
        '👋 Welcome back! Send me a link to an idealista listing, a screenshot, or copied text — I will recognize the apartment, draft a Spanish application letter, and add it to your spreadsheet.\n\n/profile — Manage Profile\n/help — Get Help'
      );
      return;
    }
    await ctx.reply(
      '👋 Hello! I will help you with searching for apartments on idealista: I can recognize listings, draft application letters in Spanish, and save everything into a Google Sheet.\n\nTo start, let\'s set up your tenant profile.'
    );
    await ctx.conversation.enter(PROFILE_CONVERSATION);
  });

  // /profile — profile card with buttons, or launches the setup conversation
  bot.command('profile', async (ctx) => {
    const userDoc = await getUserDoc(ctx.chat.id);
    const profile = userDoc?.profile;

    // New profile format — show card with control buttons.
    if (profile && profile.importantFacts) {
      await ctx.reply(
        `📋 Your Profile\n\n⭐ Important Facts: ${profile.importantFacts || '—'}\n\nℹ️ Add. Info: ${profile.additionalInfo || '—'}\n\n📊 Sheet: ${userDoc.spreadsheetId ? 'Linked' : 'Not linked'}`,
        { reply_markup: profileMenuKeyboard() }
      );
      return;
    }

    // Old format (without importantFacts) — suggest regenerating it.
    if (profile) {
      await ctx.reply(
        '⚠️ Your profile is created in an old format. Let\'s regenerate it in the new format.'
      );
    }
    await ctx.conversation.enter(PROFILE_CONVERSATION);
  });

  // /help
  bot.command('help', async (ctx) => {
    await ctx.reply(
      '🤖 *How to use the bot:*\n\n' +
        '1. /profile — set up your tenant profile (text or voice) and link your Google Sheet.\n' +
        '2. Send a *link* to an idealista listing, a *screenshot*, or *copied text*.\n' +
        '3. I will recognize the data and draft letters to the landlord (in English and Spanish).\n' +
        '4. Click "Add to sheet" to save the apartment.\n\n' +
        'Commands: /start, /profile, /help, /cancel (cancel ongoing prompt).',
      { parse_mode: 'Markdown' }
    );
  });

  // Callback: add apartment to sheet
  bot.callbackQuery(CB.ADD, async (ctx) => {
    const chatId = ctx.chat?.id;
    if (!chatId) return ctx.answerCallbackQuery();

    const userDoc = await getUserDoc(chatId);
    const apartment = userDoc?.session?.pendingApartment;
    if (!apartment || !userDoc?.spreadsheetId) {
      await ctx.answerCallbackQuery({ text: 'No active apartment to add.' });
      return;
    }

    await ctx.answerCallbackQuery({ text: 'Adding to sheet...' });
    await ctx.editMessageReplyMarkup().catch(() => {});

    try {
      await appendApartmentToSheet(userDoc.spreadsheetId, apartment);
      await clearPendingApartment(chatId);
      await ctx.reply('✅ Apartment successfully added to the sheet!');
    } catch (err: any) {
      console.error('Error adding to sheet:', err);
      await ctx.reply(
        `❌ Failed to add the apartment to the sheet.\n\n${err.message}\n\nMake sure the service account has been granted Editor rights.`
      );
    }
  });

  // Callback: add comment to apartment
  bot.callbackQuery(CB.NOTE, async (ctx) => {
    const chatId = ctx.chat?.id;
    if (!chatId) return ctx.answerCallbackQuery();

    const userDoc = await getUserDoc(chatId);
    const apartment = userDoc?.session?.pendingApartment;
    if (!apartment) {
      await ctx.answerCallbackQuery({ text: 'No active apartment.' });
      return;
    }

    await setUserSession(chatId, { state: 'AWAITING_NOTE', pendingApartment: apartment });
    await ctx.answerCallbackQuery();
    await ctx.reply('📝 Please send the comment text that you want to save along with the apartment.');
  });

  // Callback: cancel
  bot.callbackQuery(CB.CANCEL, async (ctx) => {
    const chatId = ctx.chat?.id;
    if (!chatId) return ctx.answerCallbackQuery();
    await clearPendingApartment(chatId);
    await ctx.answerCallbackQuery({ text: 'Cancelled.' });
    await ctx.editMessageReplyMarkup().catch(() => {});
    await ctx.reply('❌ Adding apartment cancelled.');
  });

  // Callback: edit important facts (simple text, no LLM)
  bot.callbackQuery(PROFILE_CB.EDIT_FACTS, async (ctx) => {
    const chatId = ctx.chat?.id;
    if (!chatId) return ctx.answerCallbackQuery();
    await setUserSession(chatId, { state: 'AWAITING_FACTS', pendingApartment: null });
    await ctx.answerCallbackQuery();
    await ctx.reply(
      `✏️ Please send new text for the "Important Facts" block (up to ${IMPORTANT_FACTS_MAX} characters). It will be saved as is.`
    );
  });

  // Callback: edit add. info (simple text, no LLM)
  bot.callbackQuery(PROFILE_CB.EDIT_INFO, async (ctx) => {
    const chatId = ctx.chat?.id;
    if (!chatId) return ctx.answerCallbackQuery();
    await setUserSession(chatId, { state: 'AWAITING_INFO', pendingApartment: null });
    await ctx.answerCallbackQuery();
    await ctx.reply(
      `✏️ Please send new text for the "Add. Info" block (up to ${ADDITIONAL_INFO_MAX} characters). It will be saved as is.`
    );
  });

  // Callback: edit spreadsheet link (simple text)
  bot.callbackQuery(PROFILE_CB.EDIT_SPREADSHEET, async (ctx) => {
    const chatId = ctx.chat?.id;
    if (!chatId) return ctx.answerCallbackQuery();
    await setUserSession(chatId, { state: 'AWAITING_SPREADSHEET', pendingApartment: null });
    await ctx.answerCallbackQuery();
    await ctx.reply(
      '📊 Please send a new Google Sheet link (e.g., https://docs.google.com/spreadsheets/d/.../edit). Editor rights must be granted to the technical service account email.'
    );
  });

  // Callback: regenerate new profile (full flow with voice/LLM)
  bot.callbackQuery(PROFILE_CB.REGEN, async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.editMessageReplyMarkup().catch(() => {});
    await ctx.conversation.enter(PROFILE_CONVERSATION);
  });

  // Voice/audio outside conversation: explain that voice is only for profile
  bot.on(['message:voice', 'message:audio'], async (ctx) => {
    await ctx.reply(
      '🎙 Voice input is only used during profile setup. Run /profile and click "Regenerate profile" to tell me about yourself using voice.'
    );
  });

  // Photo (screenshot of the listing)
  bot.on('message:photo', async (ctx) => {
    const chatId = ctx.chat.id;
    const userDoc = await getUserDoc(chatId);
    if (!requireProfile(userDoc)) {
      await ctx.reply('Please set up your profile first with /profile.');
      return;
    }

    try {
      const photos = ctx.message.photo;
      const largest = photos[photos.length - 1];
      const imageBuffer = await downloadTelegramFile(ctx.api, largest.file_id);
      // Gemini recognition can exceed webhook timeout — send to background.
      runInBackground('listing-from-photo', () =>
        processListing(ctx, chatId, userDoc, { imageBuffer, mimeType: 'image/jpeg' })
      );
    } catch (err: any) {
      console.error('Error processing photo:', err);
      await ctx.reply('❌ Failed to process the image. Please try again.');
    }
  });

  // Text messages (link / comment / copied listing text)
  bot.on('message:text', async (ctx) => {
    const chatId = ctx.chat.id;
    const text = ctx.message.text.trim();

    // Ignore unknown commands here (known ones are intercepted above)
    if (text.startsWith('/')) {
      await ctx.reply('Unknown command. Type /help for a list of commands.');
      return;
    }

    const userDoc = await getUserDoc(chatId);

    // Direct editing of profile fields (simple text, no LLM).
    const state = userDoc?.session?.state;
    if (userDoc?.profile && (state === 'AWAITING_FACTS' || state === 'AWAITING_INFO' || state === 'AWAITING_SPREADSHEET')) {
      const profile = { ...userDoc.profile };
      let replyMsg = '';
      if (state === 'AWAITING_FACTS') {
        profile.importantFacts = clampText(text, IMPORTANT_FACTS_MAX);
        await saveUserProfile(chatId, { chatId, profile });
        replyMsg = `✅ Profile updated.\n\n⭐ Important Facts: ${profile.importantFacts || '—'}\n\nℹ️ Add. Info: ${profile.additionalInfo || '—'}\n\n📊 Sheet: ${userDoc.spreadsheetId ? 'Linked' : 'Not linked'}`;
      } else if (state === 'AWAITING_INFO') {
        profile.additionalInfo = clampText(text, ADDITIONAL_INFO_MAX);
        await saveUserProfile(chatId, { chatId, profile });
        replyMsg = `✅ Profile updated.\n\n⭐ Important Facts: ${profile.importantFacts || '—'}\n\nℹ️ Add. Info: ${profile.additionalInfo || '—'}\n\n📊 Sheet: ${userDoc.spreadsheetId ? 'Linked' : 'Not linked'}`;
      } else if (state === 'AWAITING_SPREADSHEET') {
        const { extractSpreadsheetId } = await import('../utils.js');
        const id = extractSpreadsheetId(text);
        if (!id) {
           await ctx.reply('❌ Failed to recognize the Google Sheet link. Please send a link like `https://docs.google.com/spreadsheets/d/.../edit`.', { parse_mode: 'Markdown' });
           return;
        }
        
        await ctx.reply('⏳ Verifying connection and editing permissions for the spreadsheet...');
        const verification = await verifySpreadsheetAccess(id);
        if (!verification.success) {
          const serviceAccountEmail = config.googleSheetsEmail || 'bot-sheets-writer@your-project.iam.gserviceaccount.com';
          await ctx.reply(
            `❌ *Spreadsheet verification failed.*\n\n` +
            `I cannot read/write this spreadsheet. Please make sure that you:\n` +
            `1. Created the spreadsheet on Google Drive.\n` +
            `2. Added the technical email address as an *Editor*:\n` +
            `\`${serviceAccountEmail}\`\n` +
            `3. Enabled Editor permissions (not Viewer or Commenter).\n\n` +
            `*Error Details:*\n\`${verification.error}\`\n\n` +
            `Please correct the access permissions and send the link again.`,
            { parse_mode: 'Markdown' }
          );
          return;
        }
        
        await saveUserProfile(chatId, { chatId, spreadsheetId: id });
        replyMsg = `✅ Spreadsheet updated.\n\n⭐ Important Facts: ${profile.importantFacts || '—'}\n\nℹ️ Add. Info: ${profile.additionalInfo || '—'}\n\n📊 Sheet: Linked`;
      }
      await setUserSession(chatId, { state: 'IDLE', pendingApartment: null });
      await ctx.reply(
        replyMsg,
        { reply_markup: profileMenuKeyboard() }
      );
      return;
    }

    if (!requireProfile(userDoc)) {
      await ctx.reply('Please set up your profile first with /profile.');
      return;
    }

    // 1. Awaiting comment for previously recognized apartment
    if (userDoc.session?.state === 'AWAITING_NOTE' && userDoc.session.pendingApartment) {
      const apartment = { ...userDoc.session.pendingApartment, notes: text };
      await setPendingApartment(chatId, apartment);
      await ctx.reply(formatApartmentCard(apartment), { parse_mode: 'Markdown' });
      await ctx.reply('Comment saved. Add apartment to spreadsheet?', {
        reply_markup: apartmentConfirmKeyboard(),
      });
      return;
    }

    // 2. Message contains an idealista link.
    // Page scraping runs in background (see runInBackground) — otherwise the webhook times out.
    const url = findIdealistaUrl(text);
    if (url) {
      runInBackground('listing-from-url', () =>
        processListing(ctx, chatId, userDoc, { url })
      );
      return;
    }

    // 3. Sufficiently long text — assume it is copied listing text
    if (text.length > 80) {
      runInBackground('listing-from-text', () =>
        processListing(ctx, chatId, userDoc, { text })
      );
      return;
    }

    // 4. Otherwise — general hint
    await ctx.reply(
      'Please send a link to an idealista listing, a screenshot, or copied text of the listing. /help — Help.'
    );
  });
}
