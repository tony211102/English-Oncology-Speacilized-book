import Dexie, { type EntityTable } from 'dexie'
import { createEmptyCard, type Card as FsrsCard } from 'ts-fsrs'

/** Một cuốn sách (PDF) người dùng tải lên – lưu ngay trong trình duyệt. */
export interface Book {
  id?: number
  title: string
  fileName: string
  blob: Blob
  numPages: number
  lastPage: number
  createdAt: number
  lastOpenedAt: number
}

/** Kết quả giải thích một từ/cụm từ theo ngữ cảnh. */
export interface Explanation {
  term: string
  lemma: string
  partOfSpeech: string
  ipa: string
  meaningVi: string
  meaningEn: string
  contextVi: string
  contextEn: string
  sentenceVi: string
  sentenceEn: string
  notes?: string
}

/** Bộ nhớ đệm: cùng từ + cùng câu thì không phải hỏi Gemini lần nữa. */
export interface LookupCache {
  key: string
  result: Explanation
  createdAt: number
}

/** Thẻ flashcard. Trường `fsrs` dùng cho lịch ôn (Giai đoạn 2). */
export interface Flashcard {
  id?: number
  bookId: number
  page: number
  term: string
  termLower: string
  sentence: string
  explanation: Explanation
  fsrs: FsrsCard
  createdAt: number
}

export interface Setting {
  key: string
  value: string
}

export const db = new Dexie('med-reader') as Dexie & {
  books: EntityTable<Book, 'id'>
  lookups: EntityTable<LookupCache, 'key'>
  cards: EntityTable<Flashcard, 'id'>
  settings: EntityTable<Setting, 'key'>
}

db.version(1).stores({
  books: '++id, lastOpenedAt',
  lookups: 'key',
  cards: '++id, bookId, termLower, createdAt',
  settings: 'key',
})

export async function getSetting(key: string): Promise<string> {
  return (await db.settings.get(key))?.value ?? ''
}

export async function setSetting(key: string, value: string) {
  await db.settings.put({ key, value })
}

export function newFsrsCard(): FsrsCard {
  return createEmptyCard(new Date())
}
