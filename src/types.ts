import { Context } from 'grammy';
import { Conversation, ConversationFlavor } from '@grammyjs/conversations';

export interface UserProfile {
  tenantsCount?: string;
  relationship?: string;
  employment?: string;
  income?: string;
  pets?: string;
  moveInDate?: string;
  additionalInfo?: string;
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
  draftedMessage?: string;
  notes?: string;
}

// Состояние диалога пользователя (хранится в Firestore вместе с профилем)
export type ConversationState = 'IDLE' | 'AWAITING_NOTE';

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
