import { Context } from 'grammy';
import { Conversation, ConversationFlavor } from '@grammyjs/conversations';

export interface UserProfile {
  importantFacts?: string; // ≤ 200 символов — ключевые факты для письма
  additionalInfo?: string; // ≤ 500 символов — доп. контекст, выбирается под квартиру
}

export interface ApartmentData {
  url?: string;
  title?: string;
  address?: string;
  price?: number;
  rooms?: number;
  area?: number;
  pricePerMeter?: number;
  floor?: string;
  descriptionSummary?: string;
  draftedMessageRu?: string; // письмо на русском (для пользователя)
  draftedMessageEs?: string; // письмо на испанском (для отправки арендодателю)
  listingNotesRu?: string; // заметки по объявлению на русском: особенности, на что обратить внимание, какие вопросы задать
  notes?: string;
}

// Состояние диалога пользователя (хранится в Firestore вместе с профилем)
export type ConversationState =
  | 'IDLE'
  | 'AWAITING_NOTE'
  | 'AWAITING_FACTS'
  | 'AWAITING_INFO'
  | 'AWAITING_SPREADSHEET';

export interface UserSession {
  state: ConversationState;
  // Квартира, ожидающая подтверждения добавления в таблицу
  pendingApartment?: ApartmentData | null;
}

// Полный документ пользователя в коллекции `users`
export interface UserDoc {
  chatId: number;
  createdAt?: string;
  updatedAt?: string;
  spreadsheetId?: string;
  profile?: UserProfile;
  session?: UserSession;
}

// Внешний контекст (middleware-дерево бота): добавляем управление conversations.
export type MyContext = ConversationFlavor<Context>;

// Внутренний контекст, доступный внутри conversation. Дополнительные плагины
// (сессии и т.п.) внутри диалога не используются — состояние храним в Firestore.
export type MyConversationContext = Context;

export type MyConversation = Conversation<MyContext, MyConversationContext>;
