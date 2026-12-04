import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, HIGHLIGHT_COLORS, type Annotation, type HighlightColor } from '../lib/db'
import type { PDFDocumentProxy } from '../lib/pdf'

export interface Section {
  title: string
  page: number
  /** vị trí tiêu đề trên trang (tỉ lệ 0–1; y = 0 là đầu trang) */
  y?: number
  x?: number
  level: number
}

/** Đọc mục lục (bookmark) của PDF để chia ghi chú theo mục. */
export async function loadSections(doc: PDFDocumentProxy): Promise<Section[]> {
  const outline = await doc.getOutline().catch(() => null)
  if (!outline?.length) return detectHeadings(doc)
  const out: Section[] = []
  type Item = { title: string; dest: unknown; items?: Item[] }
  const walk = async (items: Item[], level: number) => {
    for (const it of items) {
      try {
        let dest = it.dest
        if (typeof dest === 'string') dest = await doc.getDestination(dest)
        if (Array.isArray(dest) && dest[0]) {
          const ref = dest[0]
          const idx = typeof ref === 'number' ? ref : await doc.getPageIndex(ref)
          out.push({ title: it.title.trim(), page: idx + 1, level })
        }
      } catch {
        /* bỏ qua mục lỗi */
      }
      if (it.items?.length && level < 2) await walk(it.items, level + 1)
    }
  }
  await walk(outline as Item[], 0)
  return out.sort((a, b) => a.page - b.page)
}

/**
 * PDF không có mục lục → tự đoán tiêu đề mục: dòng chữ to hơn hẳn chữ thân bài,
 * bỏ các dòng lặp lại ở nhiều trang (header/footer).
 */
async function detectHeadings(doc: PDFDocumentProxy): Promise<Section[]> {
  type Item = { text: string; combo: string; size: number; y: number }
  type Line = { items: Item[]; page: number; y: number; x: number; pageH: number; pageW: number }
  const lines: Line[] = []
  const comboChars = new Map<string, number>()
  for (let p = 1; p <= doc.numPages; p++) {
    const pg = await doc.getPage(p)
    const vp = pg.getViewport({ scale: 1 })
    const pageH = vp.height
    const pageW = vp.width
    const tc = await pg.getTextContent()
    let cur: Line | null = null
    for (const it of tc.items) {
      if (!('str' in it) || !it.str.trim()) continue
      const size = Math.round(Math.hypot(it.transform[2], it.transform[3]) * 2) / 2
      const y = it.transform[5]
      const combo = `${it.fontName}|${size}`
      comboChars.set(combo, (comboChars.get(combo) ?? 0) + it.str.length)
      const item = { text: it.str, combo, size, y }
      if (cur && Math.abs(y - cur.y) < size * 0.4) cur.items.push(item)
      else {
        if (cur) lines.push(cur)
        cur = { items: [item], page: p, y, x: it.transform[4], pageH, pageW }
      }
    }
    if (cur) lines.push(cur)
  }
  const total = [...comboChars.values()].reduce((a, b) => a + b, 0)
  const [bodyCombo] = [...comboChars.entries()].sort((a, b) => b[1] - a[1])[0] ?? ['|10']
  const bodySize = Number(bodyCombo.split('|')[1])
  const clean = (s: string) => s.replace(/\s+/g, ' ').trim()

  // dòng tiêu đề: cả dòng chỉ một kiểu chữ, kiểu chữ hiếm (<6% sách), không nhỏ hơn chữ thân bài
  type Cand = { text: string; combo: string; size: number; page: number; y: number; x: number }
  const cand: Cand[] = []
  for (const l of lines) {
    const combos = new Set(l.items.map((i) => i.combo))
    if (combos.size !== 1) continue
    const combo = l.items[0].combo
    const size = l.items[0].size
    if (combo === bodyCombo || size < bodySize * 0.98) continue
    if ((comboChars.get(combo) ?? 0) / total > 0.06) continue
    const text = clean(l.items.map((i) => i.text).join(' '))
    if (text.length < 3 || text.length > 90 || !/^[\p{Lu}\d]/u.test(text) || !/\p{L}{3}/u.test(text) || /[.,;]$/.test(text)) continue
    cand.push({ text, combo, size, page: l.page, y: Math.max(0, 1 - l.y / l.pageH), x: l.x / l.pageW })
  }
  // bỏ dòng lặp lại ở ≥3 trang (tiêu đề chạy đầu trang)
  const freq = new Map<string, Set<number>>()
  for (const c of cand) freq.set(c.text, (freq.get(c.text) ?? new Set()).add(c.page))
  // gộp tiêu đề bị xuống dòng (cùng trang, cùng kiểu chữ, liền nhau)
  const merged: Cand[] = []
  for (const c of cand.filter((c) => (freq.get(c.text)?.size ?? 0) < 3)) {
    const last = merged[merged.length - 1]
    if (last && last.page === c.page && last.combo === c.combo && Math.abs(c.y - last.y) < 0.03 && last.text.length + c.text.length < 90)
      last.text += ' ' + c.text
    else merged.push({ ...c })
  }
  const sizes = [...new Set(merged.map((c) => c.size))].sort((a, b) => b - a)
  return merged
    .map((c) => ({ title: c.text, page: c.page, y: c.y, x: c.x, level: Math.min(2, sizes.indexOf(c.size)) }))
    .sort((a, b) => posKey(a.page, a.x, a.y) - posKey(b.page, b.x, b.y))
}

/** Thứ tự đọc của một vị trí: trang → cột (sách 2 cột) → từ trên xuống. */
export function posKey(page: number, x = 0, y = 0) {
  return page * 10 + (x > 0.48 ? 2 : 0) + y
}

/** Mục chứa một vị trí trên trang. */
function sectionOf(sections: Section[], page: number, x = 0, y = 1) {
  const k = posKey(page, x, y)
  let s: Section | undefined
  for (const sec of sections) if (posKey(sec.page, sec.x, sec.y) <= k) s = sec
  return s
}

const dotOf = (c?: string) => HIGHLIGHT_COLORS.find((h) => h.id === c)?.dot ?? '#bbb'
const fillOf = (c?: string) => HIGHLIGHT_COLORS.find((h) => h.id === c)?.fill ?? '#eee'

function NoteItem({ a, focus, onJump }: { a: Annotation; focus: boolean; onJump: () => void }) {
  const [text, setText] = useState(a.note)
  // highlight: ô nhận xét chỉ hiện khi đã có nhận xét hoặc người đọc bấm "＋ Nhận xét"
  const [open, setOpen] = useState(!a.quote || !!a.note.trim() || focus)
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => setText(a.note), [a.note])
  useEffect(() => {
    if (focus) {
      setOpen(true)
      ref.current?.focus()
      ref.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }
  }, [focus])
  // tự lưu sau khi ngừng gõ
  useEffect(() => {
    if (text === a.note) return
    const t = setTimeout(() => db.annotations.update(a.id!, { note: text, updatedAt: Date.now() }), 500)
    return () => clearTimeout(t)
  }, [text, a.id, a.note])

  return (
    <div className={`note-item ${focus ? 'focus' : ''}`} style={{ borderLeftColor: a.quote ? dotOf(a.color) : 'var(--line)' }}>
      {a.quote ? (
        <blockquote className="note-quote" style={{ background: fillOf(a.color) }} onClick={onJump} title="Đi tới chỗ này trong sách">
          {a.quote}
        </blockquote>
      ) : (
        <div className="note-free-label" onClick={onJump}>Ghi chú · trang {a.page}</div>
      )}
      {open && <textarea
        ref={ref}
        className="note-text"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => text !== a.note && db.annotations.update(a.id!, { note: text, updatedAt: Date.now() })}
        placeholder={a.quote ? 'Nhận xét ngắn cho đoạn này…' : 'Suy nghĩ của bạn về mục/chương này…'}
        rows={Math.min(12, Math.max(a.quote ? 2 : 3, text.split('\n').length + 1))}
      />}
      <div className="note-meta">
        <button className="link-btn" onClick={onJump}>trang {a.page}</button>
        {a.quote && !open && <button className="link-btn" onClick={() => setOpen(true)}>＋ Nhận xét</button>}
        {a.quote && (
          <span className="mini-colors">
            {HIGHLIGHT_COLORS.map((c) => (
              <button
                key={c.id}
                className={`mini-dot ${a.color === c.id ? 'on' : ''}`}
                style={{ background: c.dot }}
                title={c.label}
                onClick={() => db.annotations.update(a.id!, { color: c.id, updatedAt: Date.now() })}
              />
            ))}
          </span>
        )}
        <span className="spacer" />
        <button
          className="link-btn danger"
          onClick={() => {
            if (!a.note.trim() || confirm(a.quote ? 'Xoá highlight này (kèm nhận xét)?' : 'Xoá ghi chú này?')) db.annotations.delete(a.id!)
          }}
        >
          Xoá
        </button>
      </div>
    </div>
  )
}

interface Props {
  bookId: number
  bookTitle: string
  sections: Section[]
  currentPage: number
  focusId?: number
  /** 'highlights' = các đoạn đã tô; 'notes' = ghi chú suy nghĩ theo mục/chương */
  mode: 'highlights' | 'notes'
  onJump: (a: Annotation) => void
  onClose: () => void
}

export function NotesPanel({ bookId, bookTitle, sections, currentPage, focusId, mode, onJump, onClose }: Props) {
  const isHl = mode === 'highlights'
  const anns = useLiveQuery(
    async () => (await db.annotations.where('bookId').equals(bookId).toArray()).filter((a) => (isHl ? !!a.quote : !a.quote)),
    [bookId, isHl],
  )
  const [filter, setFilter] = useState<HighlightColor | 'notes' | 'all'>('all')
  const [newId, setNewId] = useState<number>()

  const groups = useMemo(() => {
    const list = (anns ?? [])
      .filter((a) =>
        filter === 'all' ? true : filter === 'notes' ? a.note.trim().length > 0 : a.color === filter,
      )
      .sort((a, b) => posKey(a.page, a.rects?.[0]?.x, a.rects?.[0]?.y ?? 1) - posKey(b.page, b.rects?.[0]?.x, b.rects?.[0]?.y ?? 1) || a.createdAt - b.createdAt)
    const g: { title: string; page: number; items: Annotation[] }[] = []
    for (const a of list) {
      const s = sectionOf(sections, a.page, a.rects?.[0]?.x ?? 0, a.rects?.[0]?.y ?? 1)
      const title = s?.title ?? 'Chưa phân mục'
      const last = g[g.length - 1]
      if (last && last.title === title) last.items.push(a)
      else g.push({ title, page: s?.page ?? a.page, items: [a] })
    }
    return g
  }, [anns, filter, sections])

  const curSection = sectionOf(sections, currentPage, 0, 1)?.title

  async function addFree() {
    const now = Date.now()
    const id = await db.annotations.add({ bookId, page: currentPage, note: '', createdAt: now, updatedAt: now })
    setFilter('all')
    setNewId(id as number)
  }

  function exportMd() {
    const lines = [`# ${isHl ? 'Highlight' : 'Ghi chú'} – ${bookTitle}`, '', `_Xuất ngày ${new Date().toLocaleDateString('vi-VN')}_`, '']
    for (const g of groups) {
      lines.push(`## ${g.title}`, '')
      for (const a of g.items) {
        if (a.quote) lines.push(`> ${a.quote} _(tr. ${a.page})_`)
        else lines.push(`_(Ghi chú tr. ${a.page})_`)
        if (a.note.trim()) lines.push('', a.note.trim())
        lines.push('')
      }
    }
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/markdown' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `${isHl ? 'Highlight' : 'Ghi chu'} - ${bookTitle}.md`
    link.click()
    URL.revokeObjectURL(url)
  }

  const count = (c: HighlightColor) => anns?.filter((a) => a.color === c).length ?? 0
  const total = anns?.length ?? 0

  return (
    <aside className="side-panel notes-panel">
      <header className="panel-head">
        <div>
          <div className="panel-title">{isHl ? '🖍 Đoạn đã highlight' : '📝 Ghi chú của tôi'}</div>
          <div className="muted small">{total} mục · {sections.length ? `${sections.length} mục lục` : 'PDF không có mục lục'}</div>
        </div>
        <div className="lookup-actions">
          <button className="icon-btn" title="Xuất ra file Markdown" onClick={exportMd} disabled={!total}>⤓</button>
          <button className="icon-btn" title="Đóng" onClick={onClose}>✕</button>
        </div>
      </header>

      <div className="notes-tools">
        {!isHl && (
          <button className="btn primary small" onClick={addFree} title={`Ghi chú gắn với trang ${currentPage}`}>
            ＋ Ghi chú cho mục: {curSection ? (curSection.length > 34 ? curSection.slice(0, 34) + '…' : curSection) : `trang ${currentPage}`}
          </button>
        )}
        {isHl && <div className="filters">
          <button className={`chip ${filter === 'all' ? 'on' : ''}`} onClick={() => setFilter('all')}>Tất cả</button>
          <button className={`chip ${filter === 'notes' ? 'on' : ''}`} onClick={() => setFilter('notes')}>💬 Có nhận xét</button>
          {HIGHLIGHT_COLORS.map((c) =>
            count(c.id) ? (
              <button
                key={c.id}
                className={`chip ${filter === c.id ? 'on' : ''}`}
                onClick={() => setFilter(c.id)}
                title={c.label}
              >
                <span className="chip-dot" style={{ background: c.dot }} /> {count(c.id)}
              </button>
            ) : null,
          )}
        </div>}
      </div>

      <div className="panel-body">
        {total === 0 && (
          <div className="empty">
            {isHl ? (
              <>
                <p><strong>Chưa có đoạn nào được highlight.</strong></p>
                <p className="muted small">
                  • <b>Bôi đen</b> một đoạn trong sách → chọn màu để tô.<br />
                  • Các đoạn đã tô được gom ở đây theo mục của chương; bấm vào đoạn để quay lại chỗ đó trong sách.
                </p>
              </>
            ) : (
              <>
                <p><strong>Chưa có ghi chú.</strong></p>
                <p className="muted small">
                  • Bấm <b>＋ Ghi chú cho mục</b> để viết suy nghĩ của bạn về mục/chương đang đọc.<br />
                  • Ghi chú được nhóm theo mục của chương và tự lưu khi bạn gõ.
                </p>
              </>
            )}
          </div>
        )}
        {groups.map((g) => (
          <section key={g.title + g.page} className="note-group">
            <h4>
              {g.title} <span className="muted">· tr. {g.page}</span>
            </h4>
            {g.items.map((a) => (
              <NoteItem key={a.id} a={a} focus={a.id === (newId ?? focusId)} onJump={() => onJump(a)} />
            ))}
          </section>
        ))}
      </div>
    </aside>
  )
}
