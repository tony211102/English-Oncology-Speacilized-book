import { db, type Book } from './db'

/**
 * Sao lưu / khôi phục TOÀN BỘ dữ liệu của app ra một file JSON.
 * Dùng khi đổi máy, đổi trình duyệt, hoặc chuyển sang link GitHub Pages
 * (mỗi địa chỉ web có kho dữ liệu riêng).
 */

const FORMAT = 'med-reader-backup'
const isSecret = (key: string) => /key$/i.test(key) // geminiKey, openrouterKey, openaiKey

type BookOut = Omit<Book, 'blob'> & { pdf?: string; pdfType?: string; pdfSize: number }

export interface BackupFile {
  format: typeof FORMAT
  version: 1
  exportedAt: string
  withPdf: boolean
  withKeys: boolean
  tables: {
    books: BookOut[]
    cards: unknown[]
    annotations: unknown[]
    progress: unknown[]
    questions: unknown[]
    lookups: unknown[]
    activity: unknown[]
    settings: { key: string; value: string }[]
  }
}

const blobToBase64 = (b: Blob) =>
  new Promise<string>((ok, fail) => {
    const r = new FileReader()
    r.onload = () => ok(String(r.result).split(',')[1] ?? '')
    r.onerror = () => fail(r.error)
    r.readAsDataURL(b)
  })

const base64ToBlob = async (b64: string, type: string) => (await fetch(`data:${type};base64,${b64}`)).blob()

export async function buildBackup(opts: { withPdf: boolean; withKeys: boolean }): Promise<BackupFile> {
  const books: BookOut[] = []
  for (const { blob, ...b } of await db.books.toArray()) {
    const out: BookOut = { ...b, pdfSize: blob.size }
    if (opts.withPdf && blob.size) {
      out.pdf = await blobToBase64(blob)
      out.pdfType = blob.type || 'application/pdf'
    }
    books.push(out)
  }
  const settings = (await db.settings.toArray()).filter((s) => opts.withKeys || !isSecret(s.key))
  return {
    format: FORMAT,
    version: 1,
    exportedAt: new Date().toISOString(),
    ...opts,
    tables: {
      books,
      cards: await db.cards.toArray(),
      annotations: await db.annotations.toArray(),
      progress: await db.progress.toArray(),
      questions: await db.questions.toArray(),
      lookups: await db.lookups.toArray(),
      activity: await db.activity.toArray(),
      settings,
    },
  }
}

export async function downloadBackup(opts: { withPdf: boolean; withKeys: boolean }) {
  const data = await buildBackup(opts)
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `medreader-saoluu-${new Date().toLocaleDateString('sv')}${opts.withPdf ? '' : '-khongPDF'}.json`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  return { size: blob.size, books: data.tables.books.length, cards: data.tables.cards.length }
}

export function parseBackup(text: string): BackupFile {
  let data: BackupFile
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('File không phải JSON hợp lệ.')
  }
  if (data?.format !== FORMAT || !data.tables?.books) throw new Error('Đây không phải file sao lưu của MedReader.')
  return data
}

/** Tóm tắt nội dung file để hỏi người dùng trước khi khôi phục. */
export function describeBackup(d: BackupFile) {
  const t = d.tables
  const when = new Date(d.exportedAt).toLocaleString('vi-VN')
  return (
    `File sao lưu lúc ${when}:\n` +
    `• ${t.books.length} sách (${d.withPdf ? 'có kèm PDF' : 'KHÔNG kèm PDF'})\n` +
    `• ${t.cards.length} flashcard, ${t.annotations.length} ghi chú/highlight\n` +
    `• ${t.progress.length} chặng có tiến độ, ${t.questions.length} câu hỏi quiz\n` +
    `• ${d.withKeys ? 'có kèm API key' : 'không kèm API key (giữ key đang có trong trình duyệt này)'}`
  )
}

/**
 * Khôi phục: THAY toàn bộ dữ liệu hiện tại bằng dữ liệu trong file.
 * - Sách trong file không kèm PDF: nếu trình duyệt này đang có đúng file đó (cùng tên + số trang) thì giữ PDF đang có;
 *   nếu không thì sách được tạo với PDF trống → Thư viện sẽ nhắc chọn lại file.
 * - File không kèm key: giữ nguyên các key đang có.
 */
export async function restoreBackup(d: BackupFile) {
  const t = d.tables
  const oldBooks = await db.books.toArray()
  const oldSecrets = (await db.settings.toArray()).filter((s) => isSecret(s.key))

  const books: Book[] = []
  let missing = 0
  for (const { pdf, pdfType, pdfSize: _size, ...b } of t.books) {
    let blob: Blob | undefined
    if (pdf) blob = await base64ToBlob(pdf, pdfType || 'application/pdf')
    else blob = oldBooks.find((o) => o.fileName === b.fileName && o.numPages === b.numPages && o.blob.size)?.blob
    if (!blob) {
      blob = new Blob([], { type: 'application/pdf' })
      missing++
    }
    books.push({ ...b, blob })
  }

  // JSON biến ngày tháng thành chuỗi → đổi lại thành Date cho lịch ôn FSRS
  const cards = (t.cards as { fsrs: { due: unknown; last_review?: unknown } }[]).map((c) => ({
    ...c,
    fsrs: {
      ...c.fsrs,
      due: new Date(c.fsrs.due as string),
      ...(c.fsrs.last_review ? { last_review: new Date(c.fsrs.last_review as string) } : {}),
    },
  }))

  const settings = [...t.settings]
  if (!d.withKeys) for (const s of oldSecrets) if (!settings.some((x) => x.key === s.key)) settings.push(s)

  const tables = [db.books, db.cards, db.annotations, db.progress, db.questions, db.lookups, db.activity, db.settings]
  await db.transaction('rw', tables, async () => {
    for (const tb of tables) await tb.clear()
    await db.books.bulkPut(books)
    await db.cards.bulkPut(cards as never[])
    await db.annotations.bulkPut(t.annotations as never[])
    await db.progress.bulkPut(t.progress as never[])
    await db.questions.bulkPut(t.questions as never[])
    await db.lookups.bulkPut(t.lookups as never[])
    await db.activity.bulkPut((t.activity ?? []) as never[])
    await db.settings.bulkPut(settings)
  })
  return { books: books.length, missing }
}
