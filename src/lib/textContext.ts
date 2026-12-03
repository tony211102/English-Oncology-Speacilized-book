/**
 * Từ một vị trí bấm/bôi đen trong lớp chữ của PDF, lấy ra từ được chọn và câu chứa nó.
 * Lớp chữ PDF chia văn bản thành nhiều <span> rời rạc, nên ta ghép các span lân cận lại.
 */

const WORD_CHAR = /[\p{L}\p{N}'’-]/u
const BULLETS = '•○▪■●◦'

/** Ghép chữ của lớp text thành một chuỗi, kèm vị trí bắt đầu của từng span. */
function flatten(layer: HTMLElement) {
  const spans = Array.from(layer.querySelectorAll<HTMLSpanElement>('span:not(.markedContent)')).filter(
    (s) => s.childElementCount === 0,
  )
  let text = ''
  const starts = new Map<Node, number>()
  for (const s of spans) {
    const t = s.textContent ?? ''
    if (!t) continue
    // nối các span bằng khoảng trắng, trừ khi dòng trước kết thúc bằng gạch nối
    if (text && !/[\s-]$/.test(text)) text += ' '
    else if (text.endsWith('-') && /\p{Ll}/u.test(t[0] ?? '')) text = text.slice(0, -1) // ghép từ bị ngắt dòng
    starts.set(s.firstChild ?? s, text.length)
    text += t
  }
  return { text, starts }
}

function sentenceAround(text: string, start: number, end: number) {
  // ranh giới câu: . ? ! theo sau là khoảng trắng + chữ hoa / số, bỏ qua "e.g.", "et al.", "Fig."
  const isBoundary = (i: number) => {
    const ch = text[i]
    if (BULLETS.includes(ch)) return true
    if (!'.?!'.includes(ch)) return false
    const before = text.slice(Math.max(0, i - 6), i + 1)
    if (/(e\.g\.|i\.e\.|et al\.|Fig\.|vs\.|No\.|ca\.)$/.test(before)) return false
    if (/\d\.\d/.test(text.slice(i - 1, i + 2))) return false
    return /^\s+[\p{Lu}\d([•○▪■–]/u.test(text.slice(i + 1, i + 4)) || i === text.length - 1
  }
  let s = start
  while (s > 0 && !isBoundary(s - 1) && start - s < 600) s--
  let e = end
  while (e < text.length && !isBoundary(e) && e - end < 600) e++
  const stop = e < text.length && BULLETS.includes(text[e]) ? e : e + 1
  return text.slice(s, Math.min(text.length, stop)).replace(/\s+/g, ' ').trim()
}

export interface Picked {
  term: string
  sentence: string
  /** đoạn văn rộng hơn quanh vị trí chọn – dùng cho "hỏi tự do" */
  passage: string
}

function offsetOf(starts: Map<Node, number>, node: Node, offset: number): number | null {
  const base = starts.get(node) ?? (node.parentNode ? starts.get(node.parentNode) : undefined)
  return base === undefined ? null : base + offset
}

function build(text: string, start: number, end: number): Picked {
  const term = text.slice(start, end).replace(/\s+/g, ' ').trim()
  const sentence = sentenceAround(text, start, end)
  const passage = text.slice(Math.max(0, start - 900), Math.min(text.length, end + 900)).replace(/\s+/g, ' ').trim()
  return { term, sentence, passage }
}

type CaretDoc = Document & {
  caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
}

/** Tìm đúng từ nằm dưới con trỏ chuột (trả về null nếu con trỏ ở khoảng trống). */
export function wordBoundsAt(layer: HTMLElement, x: number, y: number): { node: Text; a: number; b: number } | null {
  const d = document as CaretDoc
  let node: Node | null = null
  let off = 0
  const pos = d.caretPositionFromPoint?.(x, y)
  if (pos) {
    node = pos.offsetNode
    off = pos.offset
  } else {
    const r = document.caretRangeFromPoint?.(x, y)
    if (r) {
      node = r.startContainer
      off = r.startOffset
    }
  }
  if (!node || node.nodeType !== Node.TEXT_NODE || !layer.contains(node)) return null
  const t = node.textContent ?? ''
  let a = off
  let b = off
  while (a > 0 && WORD_CHAR.test(t[a - 1])) a--
  while (b < t.length && WORD_CHAR.test(t[b])) b++
  // bỏ dấu nháy/gạch ở hai đầu
  while (a < b && /['’-]/.test(t[a])) a++
  while (b > a && /['’-]/.test(t[b - 1])) b--
  if (b - a < 2 || !/\p{L}/u.test(t.slice(a, b))) return null
  // con trỏ phải thật sự nằm trên chữ (caret API trả về chữ gần nhất kể cả khi trỏ vào khoảng trống)
  const range = document.createRange()
  range.setStart(node, a)
  range.setEnd(node, b)
  const r = range.getBoundingClientRect()
  if (x < r.left - 2 || x > r.right + 2 || y < r.top - 2 || y > r.bottom + 2) return null
  return { node: node as Text, a, b }
}

/** Bấm vào một từ. */
export function pickWordAt(layer: HTMLElement, x: number, y: number): Picked | null {
  const wb = wordBoundsAt(layer, x, y)
  if (!wb) return null
  const { text, starts } = flatten(layer)
  const s = offsetOf(starts, wb.node, wb.a)
  if (s === null) return null
  return build(text, s, s + (wb.b - wb.a))
}

/** Toạ độ các dòng của vùng bôi đen, tính theo tỉ lệ trang; gộp các mảnh trên cùng một dòng. */
export function selectionRects(range: Range, pageEl: HTMLElement) {
  const pr = pageEl.getBoundingClientRect()
  const raw = Array.from(range.getClientRects())
    .filter((r) => r.width > 1 && r.height > 1)
    .map((r) => ({
      l: Math.max(r.left, pr.left),
      r: Math.min(r.right, pr.right),
      t: Math.max(r.top, pr.top),
      b: Math.min(r.bottom, pr.bottom),
    }))
    .filter((r) => r.r > r.l && r.b > r.t)
    .sort((p, q) => p.t - q.t || p.l - q.l)
  const lines: typeof raw = []
  for (const r of raw) {
    const last = lines[lines.length - 1]
    const h = r.b - r.t
    if (last && Math.abs(last.t - r.t) < h * 0.6 && r.l <= last.r + h * 0.8) {
      last.r = Math.max(last.r, r.r)
      last.l = Math.min(last.l, r.l)
      last.t = Math.min(last.t, r.t)
      last.b = Math.max(last.b, r.b)
    } else lines.push({ ...r })
  }
  return lines.map((r) => ({
    x: (r.l - pr.left) / pr.width,
    y: (r.t - pr.top) / pr.height,
    w: (r.r - r.l) / pr.width,
    h: (r.b - r.t) / pr.height,
  }))
}

/** Bôi đen một cụm từ/câu. */
export function pickSelection(layer: HTMLElement, sel: Selection): Picked | null {
  if (sel.isCollapsed || sel.rangeCount === 0) return null
  const r = sel.getRangeAt(0)
  if (!layer.contains(r.startContainer) || !layer.contains(r.endContainer)) return null
  const raw = sel.toString().replace(/\s+/g, ' ').trim()
  if (raw.length < 2 || raw.length > 400) return null
  const { text, starts } = flatten(layer)
  const s = offsetOf(starts, r.startContainer, r.startOffset)
  const e = offsetOf(starts, r.endContainer, r.endOffset)
  if (s === null || e === null || e <= s) return { term: raw, sentence: raw, passage: raw }
  return build(text, s, e)
}
