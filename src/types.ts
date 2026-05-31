import { Context, SessionFlavor } from 'grammy';
import { Conversation, ConversationFlavor } from '@grammyjs/conversations';

export interface UserProfile {
  importantFacts?: string; // ≤ 200 characters — key facts for the letter
  additionalInfo?: string; // ≤ 500 characters — additional context, selected for the apartment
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
  draftedMessageEn?: string; // letter in English (for the user)
  draftedMessageEs?: string; // letter in Spanish (to send to the landlord)
  listingNotesEn?: string; // notes about the listing in English: peculiarities, what to pay attention to, what questions to ask
  notes?: string;
}

// User conversation state (stored in Firestore along with the profile)
export type ConversationState =
  | 'IDLE'
  | 'AWAITING_NOTE'
  | 'AWAITING_FACTS'
  | 'AWAITING_INFO'
  | 'AWAITING_SPREADSHEET';

export interface UserSession {
  state: ConversationState;
  // Apartment awaiting confirmation of addition to the sheet
  pendingApartment?: ApartmentData | null;
}

// Full user document in the `users` collection
export interface UserDoc {
  chatId: number;
  createdAt?: string;
  updatedAt?: string;
  spreadsheetId?: string;
  profile?: UserProfile;
  session?: UserSession;
}

// External context (bot middleware tree): adds conversations management.
export interface SessionData {
  conversation?: any;
}
export type MyContext = Context & SessionFlavor<SessionData> & ConversationFlavor<Context>;

// Internal context available within the conversation. Additional plugins
// (sessions, etc.) are not used inside the conversation — the state is stored in Firestore.
export type MyConversationContext = Context;

export type MyConversation = Conversation<MyContext, MyConversationContext>;
