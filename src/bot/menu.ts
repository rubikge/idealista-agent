import { InlineKeyboard } from 'grammy';

// Callback data constants for apartment confirmation buttons
export const CB = {
  ADD: 'apt:add',
  NOTE: 'apt:note',
  CANCEL: 'apt:cancel',
} as const;

// Callback data constants for profile management
export const PROFILE_CB = {
  EDIT_FACTS: 'profile:edit_facts',
  EDIT_INFO: 'profile:edit_info',
  REGEN: 'profile:regen',
  EDIT_SPREADSHEET: 'profile:edit_spreadsheet',
} as const;

/** Keyboard under the recognized apartment card. */
export function apartmentConfirmKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text('✅ Add to sheet', CB.ADD)
    .row()
    .text('📝 Add comment', CB.NOTE)
    .text('❌ Cancel', CB.CANCEL);
}

/** Profile management keyboard. */
export function profileMenuKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text('✏️ Important Facts', PROFILE_CB.EDIT_FACTS)
    .text('✏️ Add. Info', PROFILE_CB.EDIT_INFO)
    .row()
    .text('📊 Change sheet', PROFILE_CB.EDIT_SPREADSHEET)
    .row()
    .text('🔄 Regenerate profile', PROFILE_CB.REGEN);
}
