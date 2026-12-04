import { db, getSetting, setSetting, type Explanation, type GlossaryEntry } from './db'
import { explanationSchema, generateJson } from './gemini'
import { allText } from './abbr'
import type { PDFDocumentProxy } from './pdf'

/**
 * "Từ điển tra sẵn": tra TRƯỚC các thuật ngữ khó của từng trang rồi lưu vĩnh viễn,
 * để khi người đọc bấm vào từ thì nghĩa hiện ngay, không phải chờ AI.
 * Nguồn: (1) tự tra nền mỗi ngày vài trang sắp đọc, (2) nhập file JSON (Claude soạn sẵn),
 * (3) mỗi lần tra trực tiếp thành công cũng được ghi vào đây.
 */

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const keyOf = (bookId: number, page: number, termLower: string) => `${bookId}|${page}|${termLower}`

export async function addEntry(bookId: number, page: number, term: string, sentence: string, explanation: Explanation, overwrite = true) {
  const termLower = term.trim().toLowerCase()
  if (!termLower) return
  if (!overwrite && (await db.glossary.get(keyOf(bookId, page, termLower)))) return // giữ bản đã có (vd Claude soạn)
  await db.glossary.put({ key: keyOf(bookId, page, termLower), bookId, page, term: term.trim(), termLower, sentence, explanation, createdAt: Date.now() })
}

/**
 * Tìm nghĩa tra sẵn cho từ người đọc vừa bấm.
 * Ưu tiên: cùng trang + cùng câu → cùng trang → cùng câu ở trang khác → cùng từ ở trang gần nhất.
 * Cũng khớp khi người đọc bấm 1 chữ nằm trong cụm đã tra (vd bấm "papillary" trong "papillary thyroid carcinoma").
 */
export async function findPrefetched(bookId: number, term: string, sentence: string, page: number): Promise<{ entry: GlossaryEntry; sameSentence: boolean } | null> {
  const t = term.trim().toLowerCase()
  const ns = norm(sentence)
  const sameSent = (e: GlossaryEntry) => {
    const a = norm(e.sentence)
    return !!a && (a === ns || ns.includes(a) || a.includes(ns))
  }
  const exact = await db.glossary.where('[bookId+termLower]').equals([bookId, t]).toArray()
  const lemma = t.replace(/(es|s)$/, '')
  const onPage = await db.glossary.where('[bookId+page]').equals([bookId, page]).toArray()
  // bấm 1 chữ nằm trong cụm đã tra cùng câu, hoặc dạng số nhiều/số ít
  const inPhrase = onPage.filter(
    (e) => e.termLower !== t && sameSent(e) && (` ${norm(e.termLower)} `.includes(` ${norm(t)} `) || e.explanation.lemma?.toLowerCase() === lemma),
  )
  const score = (e: GlossaryEntry) => (e.page === page ? 0 : 1000 + Math.abs(e.page - page)) - (sameSent(e) ? 500 : 0)
  const best = [...exact].sort((a, b) => score(a) - score(b))[0] ?? inPhrase.sort((a, b) => a.term.length - b.term.length)[0]
  return best ? { entry: best, sameSentence: sameSent(best) } : null
}

/* ---------- tra trước một trang bằng AI ---------- */

const batchSchema = {
  type: 'OBJECT',
  properties: {
    terms: {
      type: 'ARRAY',
      items: {
        ...explanationSchema,
        properties: {
          ...explanationSchema.properties,
          sentence: { type: 'STRING', description: 'Câu chứa từ, chép NGUYÊN VĂN từ đoạn sách' },
        },
        required: [...explanationSchema.required, 'sentence'],
      },
    },
  },
  required: ['terms'],
}

export const TERMS_PER_PAGE = 6

/** Tra trước tối đa 6 từ/cụm từ khó nhất của MỘT trang, lưu vào từ điển. Trả về số từ thêm được. */
export async function prefetchPage(doc: PDFDocumentProxy, bookId: number, bookTitle: string, page: number, onStatus?: (s: string) => void) {
  const text = (await allText(doc))[page - 1]?.slice(0, 6000) ?? ''
  const have = await db.glossary.where('[bookId+page]').equals([bookId, page]).toArray()
  if (text.trim().length > 200) {
    const prompt = `Bạn là trợ giảng tiếng Anh y khoa cho một bác sĩ nội trú ung thư người Việt đang đọc sách "${bookTitle}".

Dưới đây là chữ của trang ${page}. Hãy chọn tối đa ${TERMS_PER_PAGE} từ / cụm từ mà người đọc nhiều khả năng sẽ cần tra:
thuật ngữ y khoa chuyên sâu, từ viết tắt, từ học thuật tiếng Anh khó. Bỏ qua từ thông dụng, tên người, tên tạp chí, số tham khảo.
${have.length ? `Đã tra rồi, KHÔNG chọn lại: ${have.map((h) => h.term).join(', ')}.\n` : ''}
Với mỗi từ: giải thích đúng NGHĨA TRONG CÂU chứa nó (chép nguyên văn câu vào "sentence"), thuật ngữ tiếng Việt chuẩn ở Việt Nam,
dịch cả câu sang tiếng Việt. Viết tắt: isAbbreviation=true, ghi dạng đầy đủ tiếng Anh và tiếng Việt. Không bịa số liệu.

"""${text}"""`
    const { data, source } = await generateJson<{ terms: (Explanation & { sentence: string })[] }>(prompt, batchSchema, onStatus, { slow: true })
    let n = 0
    for (const { sentence, ...ex } of data.terms ?? []) {
      if (!ex.term || !ex.meaningVi) continue
      await addEntry(bookId, page, ex.term, sentence || '', { ...ex, source: `Tra sẵn · ${source}` }, false)
      n++
    }
    await markDone(bookId, page)
    return n
  }
  await markDone(bookId, page) // trang trắng / chỉ có hình
  return 0
}

/* ---------- tự tra nền mỗi ngày ---------- */

const today = () => new Date().toLocaleDateString('sv')

async function doneSet(bookId: number) {
  return new Set<number>(JSON.parse((await getSetting(`glossDone|${bookId}`)) || '[]'))
}
async function markDone(bookId: number, page: number) {
  const s = await doneSet(bookId)
  s.add(page)
  await setSetting(`glossDone|${bookId}`, JSON.stringify([...s].sort((a, b) => a - b)))
}

export async function getGlossDaily() {
  const limit = Number((await getSetting('glossDailyPages')) || 4)
  const on = (await getSetting('glossAuto')) !== 'off'
  const raw = JSON.parse((await getSetting('glossDaily')) || '{}') as { date?: string; count?: number }
  const used = raw.date === today() ? (raw.count ?? 0) : 0
  return { on, limit, used, left: Math.max(0, limit - used) }
}
async function bumpDaily() {
  const d = await getGlossDaily()
  await setSetting('glossDaily', JSON.stringify({ date: today(), count: d.used + 1 }))
}

let running = false
/**
 * Mỗi ngày tra trước vài trang (mặc định 4) bắt đầu từ trang đang đọc trở đi.
 * Chạy nền, từng trang một; nguồn AI lỗi/bận thì dừng, lần sau mở sách làm tiếp.
 */
export async function autoPrefetch(doc: PDFDocumentProxy, bookId: number, bookTitle: string, fromPage: number, lastPage: number, onStatus: (s: string) => void) {
  if (running) return
  running = true
  try {
    const done = await doneSet(bookId)
    for (let p = Math.max(1, fromPage); p <= lastPage; p++) {
      if (done.has(p)) continue
      const d = await getGlossDaily()
      if (!d.on || d.left <= 0) break
      onStatus(`Đang tra sẵn từ khó ở trang ${p}…`)
      try {
        await prefetchPage(doc, bookId, bookTitle, p)
        await bumpDaily()
      } catch {
        break
      }
    }
  } finally {
    running = false
    onStatus('')
  }
}

export async function glossaryStats(bookId: number) {
  const all = await db.glossary.where('bookId').equals(bookId).toArray()
  const done = await doneSet(bookId)
  return { terms: all.length, pages: new Set(all.map((e) => e.page)).size, donePages: done }
}

/* ---------- nhập / xuất JSON ---------- */

export async function exportGlossary(bookId: number, bookTitle: string) {
  const all = await db.glossary.where('bookId').equals(bookId).sortBy('page')
  return JSON.stringify(
    { format: 'medreader-glossary/1', book: bookTitle, terms: all.map((e) => ({ page: e.page, sentence: e.sentence, ...e.explanation })) },
    null,
    1,
  )
}

/**
 * Nhập từ điển: { "terms": [ { "page", "term", "sentence", "meaningVi", ... } ] }.
 * Mục trùng (cùng trang + cùng từ) sẽ được ghi đè bằng bản mới.
 */
export async function importGlossary(bookId: number, json: string) {
  const data = JSON.parse(json) as { terms?: (Explanation & { page: number; sentence?: string })[] }
  if (!Array.isArray(data.terms)) throw new Error('File không có mục "terms".')
  let n = 0
  const pages = new Set<number>()
  for (const { page, sentence, ...ex } of data.terms) {
    if (!ex.term || !ex.meaningVi || !page) continue
    await addEntry(bookId, page, ex.term, sentence ?? '', { ...ex, source: ex.source || 'Nhập từ file' })
    pages.add(page)
    n++
  }
  for (const p of pages) await markDone(bookId, p) // trang đã có từ điển → tự tra nền bỏ qua
  return n
}

/**
 * Chỉ khi chạy trên máy (npm run dev): tự nạp từ điển do lịch hằng ngày của Claude soạn,
 * file `samples/glossaries/auto/<tên file PDF>.json`. Chỉ nạp khi file mới hơn lần nạp trước.
 * Bản trên GitHub Pages không đọc được file trong máy → dùng nút ⤒ nhập file ở thư mục Tải về.
 */
export async function syncFromDisk(bookId: number, fileName: string) {
  if (!import.meta.env.DEV) return 0
  try {
    const r = await fetch(`/samples/glossaries/auto/${encodeURIComponent(fileName)}.json`, { cache: 'no-store' })
    if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) return 0
    const text = await r.text()
    const updatedAt = Number(JSON.parse(text).updatedAt) || 0
    if (updatedAt <= Number((await getSetting(`glossSynced|${bookId}`)) || 0)) return 0
    const n = await importGlossary(bookId, text)
    await setSetting(`glossSynced|${bookId}`, String(updatedAt))
    return n
  } catch {
    return 0
  }
}
