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
  /** danh sách chặng đọc (lưu lại khi mở sách) – để trang Tổng quan khỏi phải mở PDF */
  units?: { key: string; from: number; to: number; title: string }[]
}

/** Kết quả giải thích một từ/cụm từ theo ngữ cảnh. */
export interface Explanation {
  term: string
  lemma: string
  partOfSpeech: string
  ipa: string
  isAbbreviation?: boolean
  abbrFullEn?: string
  abbrFullVi?: string
  meaningVi: string
  meaningEn: string
  contextVi: string
  contextEn: string
  sentenceVi: string
  sentenceEn: string
  notes?: string
  /** nguồn đã trả lời, vd "Gemini · gemini-3.8-flash" */
  source?: string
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

export type HighlightColor = 'yellow' | 'green' | 'blue' | 'pink' | 'orange'

export const HIGHLIGHT_COLORS: { id: HighlightColor; label: string; fill: string; dot: string }[] = [
  { id: 'yellow', label: 'Vàng', fill: '#fff59d', dot: '#f5d90a' },
  { id: 'green', label: 'Xanh lá', fill: '#c8f7c5', dot: '#4cc35a' },
  { id: 'blue', label: 'Xanh dương', fill: '#c6e6ff', dot: '#3b9ae8' },
  { id: 'pink', label: 'Hồng', fill: '#fdd0e4', dot: '#ec5f9e' },
  { id: 'orange', label: 'Cam', fill: '#ffdcb0', dot: '#f39a2b' },
]

/** Vị trí highlight trên trang, tính theo tỉ lệ 0–1 để đúng ở mọi mức zoom. */
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/**
 * Ghi chú: hoặc gắn với một đoạn highlight (có quote + rects + color),
 * hoặc là ghi chú tự do tại một trang (không có quote).
 */
export interface Annotation {
  id?: number
  bookId: number
  page: number
  quote?: string
  color?: HighlightColor
  rects?: Rect[]
  note: string
  createdAt: number
  updatedAt: number
}

/** 4 mức tiến độ của một chặng đọc. */
export type ProgressLevel = 'reread' | 'unclear' | 'understood' | 'applied'

export interface QuizQuestion {
  kind: string // recall | understanding | clinical
  question: string
  options: string[]
  answer: number
  explanationVi: string
  explanationEn: string
  evidence: string
  page: number
}

export interface QuizAttempt {
  at: number
  questions: QuizQuestion[]
  /** lựa chọn của người đọc cho từng câu (-1 = bỏ qua) */
  picks: number[]
  score: number
  suggested: ProgressLevel
  source?: string
}

/** Một câu hỏi trong ngân hàng câu hỏi của sách (tạo dần, dùng lại nhiều lần). */
export interface BankQuestion extends QuizQuestion {
  id?: number
  bookId: number
  unitKey: string
  source: string
  createdAt: number
  seen: number
  correct: number
  lastSeen?: number
}

/** Tiến độ một chặng đọc (một mục hoặc ~2 trang) của một cuốn sách. */
export interface Progress {
  key: string // `${bookId}|${unitKey}`
  bookId: number
  unitKey: string
  title: string
  from: number
  to: number
  level?: ProgressLevel
  /** mức do quiz gợi ý hay người đọc tự chọn */
  levelBy?: 'quiz' | 'manual'
  quizHistory: QuizAttempt[]
  updatedAt: number
}

/** Hoạt động trong một ngày – dùng để tính chuỗi ngày học (streak). */
export interface Activity {
  day: string // YYYY-MM-DD theo giờ máy
  pages: number
  reviews: number
  quiz: number
}

/** Một từ đã được tra sẵn (tự động, nhập JSON, hoặc từ lần tra trước) – bấm vào là hiện ngay. */
export interface GlossaryEntry {
  key: string // `${bookId}|${page}|${termLower}`
  bookId: number
  page: number
  term: string
  termLower: string
  sentence: string
  explanation: Explanation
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
  annotations: EntityTable<Annotation, 'id'>
  progress: EntityTable<Progress, 'key'>
  questions: EntityTable<BankQuestion, 'id'>
  activity: EntityTable<Activity, 'day'>
  glossary: EntityTable<GlossaryEntry, 'key'>
}

db.version(1).stores({
  books: '++id, lastOpenedAt',
  lookups: 'key',
  cards: '++id, bookId, termLower, createdAt',
  settings: 'key',
})

db.version(2).stores({
  annotations: '++id, bookId, page, createdAt',
})

db.version(3).stores({
  progress: 'key, bookId, updatedAt',
})

db.version(4).stores({
  questions: '++id, bookId, [bookId+unitKey], createdAt',
})

db.version(5).stores({
  activity: 'day',
})

db.version(6).stores({
  glossary: 'key, bookId, [bookId+page], [bookId+termLower]',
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
