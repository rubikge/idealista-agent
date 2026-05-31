import admin from 'firebase-admin';
import { config } from '../config.js';
import { ApartmentData, UserDoc, UserSession } from '../types.js';
import { sanitizeForFirestore } from '../utils.js';

if (admin.apps.length === 0) {
  if (config.googleCredentialsJson) {
    try {
      const credentials = JSON.parse(config.googleCredentialsJson);
      admin.initializeApp({
        credential: admin.credential.cert(credentials),
      });
      console.log('Firebase Admin successfully initialized via GOOGLE_CREDENTIALS_JSON');
    } catch (err) {
      console.error('Error parsing GOOGLE_CREDENTIALS_JSON, falling back to Application Default Credentials:', err);
      admin.initializeApp();
    }
  } else {
    admin.initializeApp();
    console.log('Firebase Admin successfully initialized via Application Default Credentials');
  }
}

export const db = admin.firestore();

// Helper functions for saving user data and sessions
const USERS_COLLECTION = 'users';
const CONVERSATIONS_COLLECTION = 'conversations';

export async function getUserDoc(chatId: number): Promise<UserDoc | null> {
  const doc = await db.collection(USERS_COLLECTION).doc(String(chatId)).get();
  if (!doc.exists) return null;
  return doc.data() as UserDoc;
}

export async function saveUserProfile(
  chatId: number,
  data: Partial<UserDoc>
): Promise<void> {
  const clean = sanitizeForFirestore(data) as any;
  await db.collection(USERS_COLLECTION).doc(String(chatId)).set(clean, { merge: true });
}

/** Saves conversation state and/or apartment awaiting confirmation. */
export async function setUserSession(
  chatId: number,
  session: UserSession
): Promise<void> {
  await saveUserProfile(chatId, { session });
}

/** Saves apartment awaiting confirmation and resets state to IDLE. */
export async function setPendingApartment(
  chatId: number,
  apartment: ApartmentData
): Promise<void> {
  await setUserSession(chatId, { state: 'IDLE', pendingApartment: apartment });
}

/** Clears pending apartment and resets state to IDLE. */
export async function clearPendingApartment(chatId: number): Promise<void> {
  await setUserSession(chatId, { state: 'IDLE', pendingApartment: null });
}

/**
 * State storage for the @grammyjs/conversations plugin.
 * Persistence is required for webhook mode on Cloud Run (scale-to-zero),
 * otherwise the multi-step profile survey is lost between requests.
 * Key is `ctx.chatId` (plugin default).
 */
export const conversationStorage = {
  async read(key: string) {
    const doc = await db.collection(CONVERSATIONS_COLLECTION).doc(key).get();
    return doc.exists ? (doc.data() as any) : undefined;
  },
  async write(key: string, state: any) {
    const clean = sanitizeForFirestore(state);
    await db.collection(CONVERSATIONS_COLLECTION).doc(key).set(clean as any);
  },
  async delete(key: string) {
    await db.collection(CONVERSATIONS_COLLECTION).doc(key).delete();
  },
};
