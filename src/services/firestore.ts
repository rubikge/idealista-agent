import admin from 'firebase-admin';
import { config } from '../config.js';
import { ApartmentData, UserDoc, UserSession } from '../types.js';

if (admin.apps.length === 0) {
  if (config.googleCredentialsJson) {
    try {
      const credentials = JSON.parse(config.googleCredentialsJson);
      admin.initializeApp({
        credential: admin.credential.cert(credentials),
      });
      console.log('Firebase Admin успешно инициализирован через GOOGLE_CREDENTIALS_JSON');
    } catch (err) {
      console.error('Ошибка парсинга GOOGLE_CREDENTIALS_JSON, откат на Application Default Credentials:', err);
      admin.initializeApp();
    }
  } else {
    admin.initializeApp();
    console.log('Firebase Admin успешно инициализирован через Application Default Credentials');
  }
}

export const db = admin.firestore();

// Вспомогательные функции для сохранения данных пользователей и сессий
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
  // Firestore не поддерживает значения undefined — очищаем их.
  const clean = JSON.parse(JSON.stringify(data));
  await db.collection(USERS_COLLECTION).doc(String(chatId)).set(clean, { merge: true });
}

/** Сохраняет состояние диалога и/или квартиру, ожидающую подтверждения. */
export async function setUserSession(
  chatId: number,
  session: UserSession
): Promise<void> {
  await saveUserProfile(chatId, { session });
}

/** Сохраняет квартиру в ожидании подтверждения и сбрасывает состояние в IDLE. */
export async function setPendingApartment(
  chatId: number,
  apartment: ApartmentData
): Promise<void> {
  await setUserSession(chatId, { state: 'IDLE', pendingApartment: apartment });
}

/** Очищает ожидающую квартиру и возвращает состояние в IDLE. */
export async function clearPendingApartment(chatId: number): Promise<void> {
  await setUserSession(chatId, { state: 'IDLE', pendingApartment: null });
}

/**
 * Хранилище состояния для плагина @grammyjs/conversations.
 * Персистентность обязательна для webhook-режима на Cloud Run (scale-to-zero),
 * иначе многошаговый опрос профиля теряется между запросами.
 * Ключ — `ctx.chatId` (по умолчанию плагина).
 */
export const conversationStorage = {
  async read(key: string) {
    const doc = await db.collection(CONVERSATIONS_COLLECTION).doc(key).get();
    return doc.exists ? (doc.data() as any) : undefined;
  },
  async write(key: string, state: any) {
    const clean = JSON.parse(JSON.stringify(state));
    await db.collection(CONVERSATIONS_COLLECTION).doc(key).set(clean);
  },
  async delete(key: string) {
    await db.collection(CONVERSATIONS_COLLECTION).doc(key).delete();
  },
};
