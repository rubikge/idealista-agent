import { InlineKeyboard } from 'grammy';

// Константы callback-данных для кнопок подтверждения квартиры
export const CB = {
  ADD: 'apt:add',
  NOTE: 'apt:note',
  CANCEL: 'apt:cancel',
} as const;

// Константы callback-данных для управления профилем
export const PROFILE_CB = {
  EDIT_FACTS: 'profile:edit_facts',
  EDIT_INFO: 'profile:edit_info',
  REGEN: 'profile:regen',
  EDIT_SPREADSHEET: 'profile:edit_spreadsheet',
} as const;

/** Клавиатура под карточкой распознанной квартиры. */
export function apartmentConfirmKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text('✅ Добавить в таблицу', CB.ADD)
    .row()
    .text('📝 Добавить комментарий', CB.NOTE)
    .text('❌ Отмена', CB.CANCEL);
}

/** Клавиатура управления профилем. */
export function profileMenuKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text('✏️ Важные факты', PROFILE_CB.EDIT_FACTS)
    .text('✏️ Доп. инфо', PROFILE_CB.EDIT_INFO)
    .row()
    .text('📊 Изменить таблицу', PROFILE_CB.EDIT_SPREADSHEET)
    .row()
    .text('🔄 Сгенерировать новый профиль', PROFILE_CB.REGEN);
}
