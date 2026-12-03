import { db, type Progress, type ProgressLevel, type QuizQuestion } from './db'
import { generateJson } from './gemini'
import { allText } from './abbr'
import type { PDFDocumentProxy } from './pdf'
import type { Section } from '../components/NotesPanel'

/* ---------- 4 mức tiến độ ---------- */

export const LEVELS: { id: ProgressLevel; label: string; color: string; hint: string }[] = [
  { id: 'reread', label: 'Cần đọc lại', color: '#b3412e', hint: 'Đúng dưới 40%' },
  { id: 'unclear', label: 'Chưa hiểu rõ', color: '#c9821f', hint: 'Đúng 40–59%' },
  { id: 'understood', label: 'Đã hiểu', color: '#2f6fb0', hint: 'Đúng ≥ 60%' },
  { id: 'applied', label: 'Vận dụng được', color: '#1f5f5b', hint: 'Đúng ≥ 80% và đúng câu tình huống lâm sàng' },
]
export const levelInfo = (l?: ProgressLevel) => LEVELS.find((x) => x.id === l)

/** Gợi ý mức tiến độ từ kết quả quiz. */
export function suggestLevel(questions: QuizQuestion[], picks: number[]): ProgressLevel {
  const ok = questions.map((q, i) => picks[i] === q.answer)
  const pct = ok.filter(Boolean).length / Math.max(1, questions.length)
  const clinicalOk = questions.every((q, i) => q.kind !== 'clinical' || ok[i])
  if (pct >= 0.8 && clinicalOk) return 'applied'
  if (pct >= 0.6) return 'understood'
  if (pct >= 0.4) return 'unclear'
  return 'reread'
}

/* ---------- chia sách thành "chặng đọc" ---------- */

export interface Unit {
  key: string
  from: number
  to: number
  title: string
}

const isMajor = (s: Section, hasOutline: boolean) =>
  hasOutline ? s.level <= 1 : /^[^a-z]*[A-Z]{3,}[^a-z]*$/.test(s.title) // tiêu đề VIẾT HOA = mục lớn
const isReferences = (t: string) => /^(key\s+)?references$|^bibliography$|^tài liệu tham khảo$/i.test(t.trim())

/**
 * Chia sách thành các chặng ~2 trang; chặng mới luôn bắt đầu ở đầu một mục lớn.
 * Bỏ phần tài liệu tham khảo ở cuối chương.
 */
export function buildUnits(sections: Section[], numPages: number): Unit[] {
  // mục lấy từ bookmark PDF không có toạ độ y; mục tự dò tiêu đề thì có
  const hasOutline = sections.length > 0 && sections.every((s) => s.y === undefined)
  const refs = sections.find((s) => isReferences(s.title) && s.page > 1)
  const last = refs ? refs.page : numPages
  const majorPages = new Set(sections.filter((s) => isMajor(s, hasOutline)).map((s) => s.page))
  const units: Unit[] = []
  let cur = 1
  while (cur <= last) {
    let end = Math.min(cur + 1, last)
    if (end > cur && majorPages.has(end)) end = cur
    const inside = sections.filter((s) => s.page >= cur && s.page <= end && !isReferences(s.title))
    // mục đang đọc dở từ trang trước cũng tính
    const carry = [...sections].reverse().find((s) => s.page < cur)
    const names = (inside.length ? inside : carry ? [carry] : []).map((s) => s.title)
    const title = names.length ? names.slice(0, 3).join(' · ') + (names.length > 3 ? ' …' : '') : `Trang ${cur}–${end}`
    units.push({ key: `p${cur}-${end}`, from: cur, to: end, title })
    cur = end + 1
  }
  return units
}

export const unitOf = (units: Unit[], page: number) => units.find((u) => page >= u.from && page <= u.to)
export const progressKey = (bookId: number, unitKey: string) => `${bookId}|${unitKey}`

export async function setLevel(bookId: number, u: Unit, level: ProgressLevel | undefined, by: 'quiz' | 'manual') {
  const key = progressKey(bookId, u.key)
  const old = await db.progress.get(key)
  const rec: Progress = old ?? { key, bookId, unitKey: u.key, title: u.title, from: u.from, to: u.to, quizHistory: [], updatedAt: 0 }
  await db.progress.put({ ...rec, title: u.title, level, levelBy: level ? by : undefined, updatedAt: Date.now() })
}

/* ---------- tạo quiz bằng AI ---------- */

const S = (description: string) => ({ type: 'STRING', description })
const quizSchema = {
  type: 'OBJECT',
  properties: {
    questions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          kind: S('One of: recall, understanding, clinical'),
          question: S('The question in English'),
          options: { type: 'ARRAY', items: S('One answer option in English, without a letter prefix'), description: 'Exactly 4 options' },
          answer: { type: 'INTEGER', description: 'Index (0-3) of the single correct option' },
          explanationVi: S('Giải thích bằng tiếng Việt vì sao đáp án đúng và vì sao các phương án khác sai, 2–4 câu, thuật ngữ y khoa chuẩn VN (giữ viết tắt tiếng Anh)'),
          explanationEn: S('Short English explanation, 1–2 sentences'),
          evidence: S('Exact short quote (max 30 words) from the text that supports the answer'),
          page: { type: 'INTEGER', description: 'Page number [Page N] where the evidence is' },
        },
        required: ['kind', 'question', 'options', 'answer', 'explanationVi', 'explanationEn', 'evidence', 'page'],
      },
    },
  },
  required: ['questions'],
}

export async function generateQuiz(
  doc: PDFDocumentProxy,
  u: Unit,
  bookTitle: string,
  onStatus?: (s: string) => void,
): Promise<{ questions: QuizQuestion[]; source: string }> {
  const pages = await allText(doc)
  let text = ''
  for (let p = u.from; p <= u.to; p++) text += `\n[Page ${p}]\n${pages[p - 1] ?? ''}\n`
  text = text.slice(0, 16000)
  if (text.replace(/\[Page \d+\]|\s/g, '').length < 300) throw new Error('Đoạn này quá ít chữ để tạo câu hỏi.')
  const n = u.to > u.from ? 5 : 4

  const prompt = `You are a medical educator writing a short self-check quiz for a Vietnamese oncology resident who is reading the textbook "${bookTitle}" in English.

The resident has just read the following pages (section: "${u.title}"). Text was extracted from a 2-column PDF, so lines may be slightly out of order; ignore running headers, figure/table fragments, author names and reference numbers.

"""${text}"""

Write exactly ${n} multiple-choice questions IN ENGLISH, using ONLY facts stated in this text (no outside knowledge, no facts from other chapters):
- ${n - 2} "recall" questions on key facts (definitions, numbers, classifications, risk factors, first-line management)
- 1 "understanding" question (why/how, mechanism, comparison)
- 1 "clinical" question: a brief patient vignette (age, sex, findings) whose correct answer requires applying the text.
Rules: 4 options each, exactly one correct, plausible distractors from the same domain; vary the position of the correct answer; give the page number [Page N] where the supporting evidence is; quote the evidence verbatim. Do not invent numbers.`

  const { data, source } = await generateJson<{ questions: QuizQuestion[] }>(prompt, quizSchema, onStatus, { slow: true })
  const questions = (data.questions ?? [])
    .filter((q) => q.question && Array.isArray(q.options) && q.options.length >= 2)
    .map((q) => ({
      ...q,
      kind: ['recall', 'understanding', 'clinical'].includes(q.kind) ? q.kind : 'recall',
      options: q.options.slice(0, 4).map((o) => o.replace(/^\s*[A-Da-d][.)]\s+/, '')),
      answer: Math.min(Math.max(0, Number(q.answer) || 0), Math.min(4, q.options.length) - 1),
      page: q.page >= u.from && q.page <= u.to ? q.page : u.from,
    }))
  if (!questions.length) throw new Error('AI không tạo được câu hỏi. Thử lại nhé.')
  return { questions, source }
}
