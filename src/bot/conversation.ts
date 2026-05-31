import { MyConversation, MyConversationContext, UserProfile } from '../types.js';
import { getUserDoc, saveUserProfile } from '../services/firestore.js';
import { summarizeProfile, transcribeProfileAudio } from '../services/llm.js';
import { downloadTelegramFile, detectAudioFormat } from '../services/telegram.js';
import { extractSpreadsheetId } from '../utils.js';
import { config } from '../config.js';
import { verifySpreadsheetAccess } from '../services/sheets.js';

const PROFILE_INTRO = `🏡 *Tenant Profile Setup*

Tell me about yourself in a single message — *via text or voice* 🎙. I will use this information to draft polite, convincing letters to landlords in Spanish for each apartment.

What is useful to mention:
• who will be living there (how many people, relationship);
• job and contract type (especially valued: *contrato indefinido*);
• verifiable income;
• pets (or lack thereof);
• desired move-in date and lease duration;
• anything else in your favor (non-smoking, tidy, ready to provide bank statements, etc.).

_Send all of this in one message. To cancel — /cancel._`;

/** Prompts the user for a Google Sheet link (text, with /cancel option). */
async function askSpreadsheet(
  conversation: MyConversation,
  ctx: MyConversationContext
): Promise<string> {
  const serviceAccountEmail =
    config.googleSheetsEmail || 'bot-sheets-writer@your-project.iam.gserviceaccount.com';
  const prompt = `📊 *Link Google Sheet*

1. Create a Google Sheet on your Google Drive.
2. Grant *Editor* permissions to the technical email address:

\`${serviceAccountEmail}\`

3. Send me the *link* to this sheet.`;

  await ctx.reply(prompt, { parse_mode: 'Markdown' });

  while (true) {
    const next = await conversation.waitFor('message:text');
    const text = next.message.text?.trim() || '';
    console.log(`[askSpreadsheet] Message received: ${text.substring(0, 50)}...`);

    if (text === '/cancel') {
      await ctx.reply('❌ Setup cancelled. You can return to it using the /profile command.');
      throw new Error('CONVERSATION_CANCELLED');
    }

    const id = extractSpreadsheetId(text);
    if (id) {
      console.log(`[askSpreadsheet] Successfully extracted spreadsheet ID: ${id}`);
      await ctx.reply('⏳ Verifying connection and editing permissions for the spreadsheet...');
      
      const verification = await conversation.external(() => verifySpreadsheetAccess(id));
      if (verification.success) {
        console.log(`[askSpreadsheet] Verification succeeded for spreadsheet ID: ${id}`);
        return id;
      }
      
      console.warn(`[askSpreadsheet] Verification failed for spreadsheet ID ${id}: ${verification.error}`);
      await ctx.reply(
        `❌ *Spreadsheet verification failed.*\n\n` +
        `I cannot read/write this spreadsheet. Please make sure that you:\n` +
        `1. Created the spreadsheet on Google Drive.\n` +
        `2. Added the technical email address as an *Editor*:\n` +
        `\`${serviceAccountEmail}\`\n` +
        `3. Enabled Editor permissions (not Viewer or Commenter).\n\n` +
        `*Error Details:*\n\`${verification.error}\`\n\n` +
        `Please correct the access permissions and send the link again (or type /cancel).`,
        { parse_mode: 'Markdown' }
      );
      continue;
    }

    console.log('[askSpreadsheet] Link not recognized.');

    await ctx.reply(
      '❌ Failed to recognize the Google Sheet link. The link must look like `https://docs.google.com/spreadsheets/d/.../edit`. Please send it again or type /cancel.',
      { parse_mode: 'Markdown' }
    );
  }
}

/**
 * Profile setup scenario: single question block, accepting text or voice,
 * summarizing into two blocks, and saving WITHOUT confirmation. Edits are done via /profile.
 */
export async function setupProfileConversation(
  conversation: MyConversation,
  ctx: MyConversationContext
) {
  try {
    const chatId = ctx.chat?.id;
    if (!chatId) return;

    const existingDoc = await conversation.external(() => getUserDoc(chatId));

    await ctx.reply(PROFILE_INTRO, { parse_mode: 'Markdown' });

    // Wait for text or voice/audio input, retry upon recognition error.
    let profile: UserProfile | null = null;
    while (!profile) {
      const next = await conversation.waitFor([
        'message:text',
        'message:voice',
        'message:audio',
      ]);
      const msg = next.message;

      if (msg.text?.trim() === '/cancel') {
        await ctx.reply('❌ Profile setup cancelled. You can return to it using the /profile command.');
        throw new Error('CONVERSATION_CANCELLED');
      }

      try {
        if (msg.voice || msg.audio) {
          await ctx.reply('🎙 Transcribing voice message, one second...');
          const fileId = msg.voice ? msg.voice.file_id : msg.audio!.file_id;
          const format = msg.voice ? 'ogg' : detectAudioFormat(msg.audio!);
          profile = await conversation.external(async () => {
            const buffer = await downloadTelegramFile(next.api, fileId);
            return transcribeProfileAudio(buffer, format);
          });
        } else if (msg.text) {
          await ctx.reply('⏳ Processing your response...');
          const raw = msg.text.trim();
          profile = await conversation.external(() => summarizeProfile(raw));
        } else {
          await ctx.reply('Please send information about yourself via text or voice message. Type /cancel to cancel.');
        }
      } catch (err) {
        console.error('Error processing profile input:', err);
        await ctx.reply('❌ Failed to process the message. Please try sending it again or type /cancel.');
      }
    }

    // Save profile immediately without confirmation.
    await conversation.external(async () => {
      await saveUserProfile(chatId, {
        chatId,
        profile,
        session: { state: 'IDLE', pendingApartment: null },
        updatedAt: new Date().toISOString(),
      });
    });

    await ctx.reply(
      `✅ Profile saved.\n\n⭐ Important Facts:\n${profile.importantFacts || '—'}\n\nℹ️ Additional Info:\n${profile.additionalInfo || '—'}\n\nKey edits can be done using the /profile command.`
    );

    // Link Google Sheet — separate step, only if it is not linked yet.
    if (!existingDoc?.spreadsheetId) {
      const spreadsheetId = await askSpreadsheet(conversation, ctx);
      await conversation.external(() => saveUserProfile(chatId, { chatId, spreadsheetId }));
      await ctx.reply(
        '🎉 Done! Spreadsheet is linked. Now send me links to idealista listings, screenshots, or copied description text — I will recognize the apartment, draft the application letters, and save them to your spreadsheet.'
      );
    }
  } catch (error: any) {
    if (error.message === 'CONVERSATION_CANCELLED') {
      return;
    }
    console.error('Error during profile setup:', error);
    await ctx.reply('❌ An error occurred during profile setup. Please start over using the /profile command.');
  }
}
