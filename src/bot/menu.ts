import { InlineKeyboard } from 'grammy';

// Константы callback-данных для кнопок подтверждения квартиры
export const CB = {
  ADD: 'apt:add',
  NOTE: 'apt:note',
  CANCEL: 'apt:cancel',
} as const;

/** Клавиатура под карточкой распознанной квартиры. */
export function apartmentConfirmKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text('✅ Добавить в таблицу', CB.ADD)
    .row()
    .text('📝 Добавить комментарий', CB.NOTE)
    .text('❌ Отмена', CB.CANCEL);
}
