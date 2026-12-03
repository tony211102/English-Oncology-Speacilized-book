import { db, getSetting, setSetting, type BankQuestion, type Progress, type ProgressLevel, type QuizQuestion } from './db'
import { generateJson } from './gemini'
import { logActivity } from './activity'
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

/**
 * Soạn MỘT ÍT câu hỏi (mặc định 2) cho một chặng – request nhỏ nên nguồn miễn phí vẫn kịp trả lời.
 * `kinds` = loại câu cần soạn; `avoid` = câu đã có trong ngân hàng để không lặp.
 */
export async function generateQuestions(
  doc: PDFDocumentProxy,
  u: Unit,
  bookTitle: string,
  kinds: string[],
  avoid: string[] = [],
  onStatus?: (s: string) => void,
  /** đoạn thứ mấy của chặng (xoay vòng) – mỗi lần chỉ gửi ~5.000 ký tự cho nhẹ */
  part = 0,
): Promise<{ questions: QuizQuestion[]; source: string }> {
  const chunks = await unitChunks(doc, u)
  const text = chunks[part % chunks.length]
  if (!text || text.replace(/\[Page \d+\]|\s/g, '').length < 300) throw new Error('Đoạn này quá ít chữ để tạo câu hỏi.')
  const want = kinds
    .map((k) =>
      k === 'clinical'
        ? '1 "clinical" question: a brief patient vignette (age, sex, findings) whose answer requires applying the text'
        : k === 'understanding'
          ? '1 "understanding" question (why/how, mechanism, comparison)'
          : '1 "recall" question on a key fact (definition, number, classification, risk factor, management)',
    )
    .join('\n- ')

  const prompt = `You are a medical educator writing self-check questions for a Vietnamese oncology resident reading the textbook "${bookTitle}" in English.

Text of the pages just read (section: "${u.title}"; extracted from a 2-column PDF, lines may be out of order; ignore running headers, author names, reference numbers):

"""${text}"""

Write exactly ${kinds.length} multiple-choice question(s) IN ENGLISH using ONLY facts stated in this text:
- ${want}
Rules: 4 options, exactly one correct, plausible distractors; random position of the correct answer; give the page [Page N] of the evidence and quote it verbatim; do not invent numbers; keep explanations concise.${
    avoid.length ? `\nDo NOT repeat or rephrase these existing questions; test DIFFERENT facts:\n${avoid.map((q) => `* ${q}`).join('\n')}` : ''
  }`

  const { data, source } = await generateJson<{ questions: QuizQuestion[] }>(prompt, quizSchema, onStatus, { slow: true })
  const questions = (data.questions ?? [])
    .filter((q) => q.question && Array.isArray(q.options) && q.options.length >= 2)
    .map((q) => normalize(q, u))
  if (!questions.length) throw new Error('AI không tạo được câu hỏi. Thử lại nhé.')
  return { questions, source }
}

function normalize(q: QuizQuestion, u: Unit): QuizQuestion {
  const options = q.options.slice(0, 4).map((o) => String(o).replace(/^\s*[A-Da-d][.)]\s+/, ''))
  return {
    kind: ['recall', 'understanding', 'clinical'].includes(q.kind) ? q.kind : 'recall',
    question: String(q.question),
    options,
    answer: Math.min(Math.max(0, Number(q.answer) || 0), options.length - 1),
    explanationVi: q.explanationVi ?? '',
    explanationEn: q.explanationEn ?? '',
    evidence: q.evidence ?? '',
    page: q.page >= u.from && q.page <= u.to ? Number(q.page) : u.from,
  }
}

/** Chia chữ của chặng thành các đoạn ~5.000 ký tự (cắt ở ranh giới câu), giữ nhãn [Page N]. */
const CHUNK = 5000
export async function unitChunks(doc: PDFDocumentProxy, u: Unit): Promise<string[]> {
  const pages = await allText(doc)
  const out: string[] = []
  for (let p = u.from; p <= u.to; p++) {
    let t = pages[p - 1] ?? ''
    while (t.length > 0) {
      let cut = t.length <= CHUNK ? t.length : t.lastIndexOf('. ', CHUNK) + 1 || CHUNK
      if (t.length - cut < 1200) cut = t.length // phần thừa quá ngắn thì gộp luôn
      out.push(`[Page ${p}]\n${t.slice(0, cut)}`)
      t = t.slice(cut).trim()
    }
  }
  return out.length ? out : ['']
}

/* ---------- ngân hàng câu hỏi ---------- */

/** Mỗi chặng cần bao nhiêu câu thì coi là "đủ" (tự soạn dần đến mức này). */
export const TARGET_PER_UNIT = 5

export const bankFor = (bookId: number, unitKey: string) => db.questions.where('[bookId+unitKey]').equals([bookId, unitKey]).toArray()

/** Loại câu nên soạn tiếp: ưu tiên có 1 câu lâm sàng, 1 câu hiểu, còn lại ghi nhớ. */
export function nextKinds(existing: QuizQuestion[], n: number) {
  const have = (k: string) => existing.filter((q) => q.kind === k).length
  const out: string[] = []
  if (!have('clinical')) out.push('clinical')
  if (!have('understanding')) out.push('understanding')
  while (out.length < n) out.push('recall')
  return out.slice(0, n)
}

export async function addToBank(bookId: number, u: Unit, qs: QuizQuestion[], source: string) {
  const old = new Set((await bankFor(bookId, u.key)).map((q) => q.question.trim().toLowerCase()))
  const fresh = qs.filter((q) => !old.has(q.question.trim().toLowerCase()))
  await db.questions.bulkAdd(fresh.map((q) => ({ ...q, bookId, unitKey: u.key, source, createdAt: Date.now(), seen: 0, correct: 0 })))
  return fresh.length
}

/** Chọn tối đa n câu cho 1 lượt: câu chưa làm / hay sai lên trước, luôn kèm 1 câu lâm sàng nếu có. */
export function pickForRound(bank: BankQuestion[], n = 5): BankQuestion[] {
  const score = (q: BankQuestion) => (q.seen ? q.correct / q.seen : -1) + Math.random() * 0.3
  const sorted = [...bank].sort((a, b) => score(a) - score(b))
  const picked = sorted.slice(0, n)
  const clinical = sorted.find((q) => q.kind === 'clinical')
  if (clinical && !picked.includes(clinical)) picked[picked.length - 1] = clinical
  return picked.sort((a, b) => a.page - b.page)
}

export async function recordAnswers(qs: BankQuestion[], picks: number[]) {
  const now = Date.now()
  await db.transaction('rw', db.questions, async () => {
    for (const [i, q] of qs.entries())
      if (q.id) await db.questions.update(q.id, { seen: q.seen + 1, correct: q.correct + (picks[i] === q.answer ? 1 : 0), lastSeen: now })
  })
  const answered = picks.filter((p) => p >= 0).length
  if (answered) void logActivity('quiz', answered)
}

/* ---------- soạn dần mỗi ngày ---------- */

const today = () => new Date().toLocaleDateString('sv') // YYYY-MM-DD theo giờ máy
export async function getDaily() {
  const limit = Number((await getSetting('quizDailyLimit')) || 6)
  const on = (await getSetting('quizAutoGen')) !== 'off'
  let used = 0
  try {
    const d = JSON.parse((await getSetting('quizGenDaily')) || '{}')
    if (d.date === today()) used = d.count ?? 0
  } catch {
    /* bỏ qua */
  }
  return { on, limit, used, left: Math.max(0, limit - used) }
}
async function bumpDaily(n: number) {
  const { used } = await getDaily()
  await setSetting('quizGenDaily', JSON.stringify({ date: today(), count: used + n }))
}

/** Soạn thêm câu cho một chặng (bấm tay hoặc tự động). Trả về số câu mới. */
export async function growUnit(doc: PDFDocumentProxy, bookId: number, bookTitle: string, u: Unit, n = 2, onStatus?: (s: string) => void) {
  const bank = await bankFor(bookId, u.key)
  const part = Math.floor(bank.length / 2) + Math.floor(Math.random() * 2) // xoay vòng các đoạn
  const { questions, source } = await generateQuestions(doc, u, bookTitle, nextKinds(bank, n), bank.map((q) => q.question), onStatus, part)
  const added = await addToBank(bookId, u, questions, source)
  await bumpDaily(questions.length)
  return added
}

let filling = false
/**
 * Tự soạn dần: với các chặng ĐÃ ĐỌC còn thiếu câu, mỗi lần soạn 2 câu, cho đến khi
 * hết hạn mức trong ngày. Gặp lỗi (nguồn AI bận) thì dừng, hôm sau/lần sau mở sách làm tiếp.
 */
export async function autoFill(doc: PDFDocumentProxy, bookId: number, bookTitle: string, units: Unit[], readUpTo: number, onStatus: (s: string) => void) {
  if (filling) return
  filling = true
  try {
    for (;;) {
      const d = await getDaily()
      if (!d.on || d.left <= 0) break
      let target: Unit | undefined
      let have = 0
      for (const u of units.filter((x) => x.from <= readUpTo)) {
        have = (await bankFor(bookId, u.key)).length
        if (have < TARGET_PER_UNIT) {
          target = u
          break
        }
      }
      if (!target) break
      onStatus(`Đang soạn dần câu hỏi cho tr. ${target.from}–${target.to}…`)
      try {
        await growUnit(doc, bookId, bookTitle, target, Math.min(2, d.left, TARGET_PER_UNIT - have))
      } catch {
        break
      }
    }
  } finally {
    filling = false
    onStatus('')
  }
}

/* ---------- nhập / xuất ngân hàng câu hỏi (JSON) ---------- */

export async function exportBank(bookId: number, bookTitle: string) {
  const qs = await db.questions.where('bookId').equals(bookId).toArray()
  return JSON.stringify(
    {
      format: 'medreader-questions/1',
      book: bookTitle,
      questions: qs.map(({ id: _id, bookId: _b, ...q }) => q),
    },
    null,
    2,
  )
}

/**
 * Nhập câu hỏi từ file JSON: { questions: [{ question, options[4], answer (0-3), page, kind?, explanationVi?, explanationEn?, evidence?, unitKey? }] }.
 * Câu không có unitKey được xếp vào chặng theo số trang. Bỏ câu trùng.
 */
export async function importBank(bookId: number, units: Unit[], json: string) {
  const data = JSON.parse(json)
  const list: (QuizQuestion & { unitKey?: string; source?: string })[] = Array.isArray(data) ? data : data.questions
  if (!Array.isArray(list)) throw new Error('File không đúng định dạng (cần mảng "questions").')
  let added = 0
  let skipped = 0
  for (const raw of list) {
    const u = units.find((x) => x.key === raw.unitKey) ?? unitOf(units, Number(raw.page))
    if (!u || !raw.question || !Array.isArray(raw.options) || raw.options.length < 2) {
      skipped++
      continue
    }
    const n = await addToBank(bookId, u, [normalize(raw, u)], raw.source || 'Nhập từ file')
    if (n) added++
    else skipped++
  }
  return { added, skipped }
}
