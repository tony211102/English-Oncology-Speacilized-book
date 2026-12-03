import type { PDFDocumentProxy } from './pdf'

/**
 * Tìm chỗ sách định nghĩa một từ viết tắt, vd "…papillary thyroid cancer (PTC)…".
 * Sách thường chỉ định nghĩa ở lần xuất hiện đầu tiên, có khi ở trang trước –
 * nên quét toàn bộ PDF (chữ của từng trang được lưu tạm sau lần đọc đầu).
 */
const pageTextCache = new WeakMap<PDFDocumentProxy, Promise<string[]>>()

/** Chữ của từng trang (phần tử 0 = trang 1), có lưu tạm. */
export function allText(doc: PDFDocumentProxy) {
  let p = pageTextCache.get(doc)
  if (!p) {
    p = (async () => {
      const out: string[] = []
      for (let i = 1; i <= doc.numPages; i++) {
        const tc = await (await doc.getPage(i)).getTextContent()
        out.push(tc.items.map((it) => ('str' in it ? it.str : '')).join(' ').replace(/\s+/g, ' '))
      }
      return out
    })()
    pageTextCache.set(doc, p)
  }
  return p
}

export function looksLikeAbbreviation(term: string) {
  const t = term.trim()
  return /^[A-Za-z0-9-]{2,8}s?$/.test(t) && (t.match(/[A-Z]/g)?.length ?? 0) >= 2
}

export async function findDefinition(doc: PDFDocumentProxy, term: string): Promise<string | undefined> {
  const t = term.trim().replace(/s$/, '')
  const esc = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`\\(\\s*${esc}s?\\s*[,;)]`)
  const pages = await allText(doc)
  for (const text of pages) {
    const m = re.exec(text)
    if (m) return text.slice(Math.max(0, m.index - 140), m.index + m[0].length).trim()
  }
  return undefined
}
