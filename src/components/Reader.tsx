import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, HIGHLIGHT_COLORS, type Annotation, type HighlightColor, type Rect } from '../lib/db'
import { openPdf, type PDFDocumentProxy } from '../lib/pdf'
import { pickSelection, pickWordAt, selectionRects, wordBoundsAt, type Picked } from '../lib/textContext'
import { PageView } from './PageView'
import { LookupPanel } from './LookupPanel'
import { NotesPanel, loadSections, type Section } from './NotesPanel'
import { QuizPanel } from './QuizPanel'
import { GlossaryPanel } from './GlossaryPanel'
import { autoPrefetch, syncFromDisk } from '../lib/glossary'
import { autoFill, buildUnits, unitOf, type Unit } from '../lib/quiz'
import { logActivity } from '../lib/activity'

type Panel =
  | { type: 'lookup'; picked: Picked & { page: number } }
  | { type: 'notes'; mode: 'highlights' | 'notes'; focusId?: number }
  | { type: 'quiz'; startKey?: string }
  | { type: 'gloss' }
  | null

interface PendingSelection {
  picked: Picked
  page: number
  rects: Rect[]
  /** vị trí thanh công cụ (toạ độ màn hình) */
  x: number
  y: number
  below: boolean
}

const EMPTY: Annotation[] = []

export function Reader({ bookId, startPage, onBack }: { bookId: number; startPage?: number; onBack: () => void }) {
  const book = useLiveQuery(() => db.books.get(bookId), [bookId])
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [baseSize, setBaseSize] = useState({ width: 612, height: 792 })
  const [scale, setScale] = useState(0)
  const [page, setPage] = useState(1)
  const [panel, setPanel] = useState<Panel>(null)
  const [sel, setSel] = useState<PendingSelection | null>(null)
  const [sections, setSections] = useState<Section[]>([])
  const [flashId, setFlashId] = useState<number>()
  const scroller = useRef<HTMLDivElement>(null)
  const restored = useRef(false)
  const hoverRaf = useRef(0)
  const shownPage = useRef(0)

  const cards = useLiveQuery(() => db.cards.where('bookId').equals(bookId).toArray(), [bookId])
  const savedTerms = useMemo(() => new Set((cards ?? []).map((c) => c.termLower)), [cards])
  const anns = useLiveQuery(() => db.annotations.where('bookId').equals(bookId).toArray(), [bookId])
  const annsByPage = useMemo(() => {
    const m = new Map<number, Annotation[]>()
    for (const a of anns ?? []) if (a.rects?.length) m.set(a.page, [...(m.get(a.page) ?? []), a])
    return m
  }, [anns])
  const hlCount = anns?.filter((a) => a.quote).length ?? 0
  const noteCount = (anns?.length ?? 0) - hlCount

  // ---------- chặng đọc & gợi ý làm quiz ----------
  const units = useMemo(() => (doc ? buildUnits(sections, doc.numPages) : []), [sections, doc])
  // lưu danh sách chặng vào sách để trang Tổng quan dùng (chỉ ghi khi có thay đổi)
  useEffect(() => {
    if (!units.length || !book) return
    const plain = units.map(({ key, from, to, title }) => ({ key, from, to, title }))
    if (JSON.stringify(plain) !== JSON.stringify(book.units ?? [])) void db.books.update(bookId, { units: plain })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [units, bookId, !!book])
  const progressKeys = useLiveQuery(
    async () => new Set((await db.progress.where('bookId').equals(bookId).toArray()).map((p) => p.unitKey)),
    [bookId],
  )
  const [justFinished, setJustFinished] = useState<Unit | null>(null)
  const [bgStatus, setBgStatus] = useState('')
  const [glossStatus, setGlossStatus] = useState('')
  const pageRef = useRef(page)
  pageRef.current = page

  // Tự tra sẵn từ khó ở vài trang sắp đọc (mỗi ngày tối đa N trang) – chạy nền 3 s sau khi mở sách
  useEffect(() => {
    if (!doc || !units.length || !book) return
    const last = units[units.length - 1].to // bỏ phần tài liệu tham khảo
    const t = setTimeout(async () => {
      // nạp trước từ điển Claude soạn theo lịch (nếu có) để tự tra nền bỏ qua các trang đó
      const n = await syncFromDisk(bookId, book.fileName)
      if (n) setGlossStatus(`Đã nạp ${n} từ Claude soạn sẵn`)
      void autoPrefetch(doc, bookId, book.title, pageRef.current, last, setGlossStatus)
    }, 3000)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, units.length, Math.floor(page / 4)])

  // Tự soạn dần câu hỏi (vài câu/ngày) cho các đoạn đã đọc – chạy nền, 1 request nhỏ mỗi lần
  const maxRead = Math.max(page, book?.lastPage ?? 0)
  useEffect(() => {
    if (!doc || !units.length || !book) return
    const t = setTimeout(() => void autoFill(doc, bookId, book.title, units, maxRead, setBgStatus), 8000)
    return () => clearTimeout(t)
    // chạy lại khi đọc sang chặng mới
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, units, unitOf(units, maxRead)?.key])
  const dismissed = useRef(new Set<string>())
  const prevPage = useRef(0)
  useEffect(() => {
    const prev = prevPage.current
    prevPage.current = page
    if (!restored.current || !prev || page !== prev + 1) return // chỉ khi đọc tiếp sang trang kế
    const u = unitOf(units, prev)
    if (!u || page <= u.to) return
    if (progressKeys?.has(u.key) || dismissed.current.has(u.key)) return
    setJustFinished(u)
  }, [page, units, progressKeys])

  // Mở PDF
  useEffect(() => {
    if (!book || doc) return
    let d: PDFDocumentProxy | null = null
    openPdf(book.blob).then(async (pdf) => {
      d = pdf
      const p1 = await pdf.getPage(1)
      const vp = p1.getViewport({ scale: 1 })
      setBaseSize({ width: vp.width, height: vp.height })
      setDoc(pdf)
      loadSections(pdf).then(setSections)
      db.books.update(bookId, { lastOpenedAt: Date.now() })
    })
    return () => {
      void d?.cleanup()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book?.id])

  // Mặc định: vừa chiều ngang khung đọc
  useEffect(() => {
    if (!doc || scale) return
    const w = scroller.current?.clientWidth ?? 900
    setScale(Math.min(1.6, Math.max(0.8, (w - 48) / baseSize.width)))
  }, [doc, baseSize, scale])

  // Mở lại đúng trang đang đọc dở
  useEffect(() => {
    if (!doc || !scale || !book || restored.current) return
    restored.current = true
    const target = startPage && startPage <= doc.numPages ? startPage : book.lastPage || 1
    scroller.current?.querySelector(`[data-page="${target}"]`)?.scrollIntoView({ block: 'start' })
  }, [doc, scale, book])

  // Theo dõi trang hiện tại
  const onScroll = useCallback(() => {
    setSel(null)
    clearHover()
    const el = scroller.current
    if (!el) return
    const mid = el.getBoundingClientRect().top + el.clientHeight * 0.35
    for (const p of el.querySelectorAll<HTMLElement>('.pdf-page')) {
      const r = p.getBoundingClientRect()
      if (r.top <= mid && r.bottom >= mid) {
        const n = Number(p.dataset.page)
        setPage((old) => (old === n ? old : n))
        break
      }
    }
  }, [])

  useEffect(() => {
    if (!restored.current) return
    const t = setTimeout(() => {
      db.books.update(bookId, { lastPage: page })
      // tính 1 trang đã đọc mỗi khi dừng ở trang khác ≥ 0,4 s (lần mở sách đầu tiên không tính)
      if (shownPage.current && shownPage.current !== page) void logActivity('pages')
      shownPage.current = page
    }, 400)
    return () => clearTimeout(t)
  }, [page, bookId])

  function zoom(next: number) {
    const keep = page
    setScale(Math.round(Math.min(3, Math.max(0.5, next)) * 100) / 100)
    requestAnimationFrame(() =>
      scroller.current?.querySelector(`[data-page="${keep}"]`)?.scrollIntoView({ block: 'start' }),
    )
  }

  function goTo(n: number, smooth = true) {
    const p = Math.min(doc?.numPages ?? 1, Math.max(1, n))
    scroller.current
      ?.querySelector(`[data-page="${p}"]`)
      ?.scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'auto' })
  }

  /** Đi tới một highlight và cho nó nhấp nháy */
  function jumpTo(a: Annotation) {
    const pageEl = scroller.current?.querySelector<HTMLElement>(`[data-page="${a.page}"]`)
    const sc = scroller.current
    if (!pageEl || !sc) return
    const y = (a.rects?.[0]?.y ?? 0) * pageEl.offsetHeight
    sc.scrollTo({ top: pageEl.offsetTop + y - sc.clientHeight * 0.3, behavior: 'smooth' })
    setFlashId(a.id)
    setTimeout(() => setFlashId(undefined), 1600)
  }

  // ---------- rê chuột: tô vàng đúng 1 từ ----------
  // Vẽ 1 khung vàng nằm đè lên từ (không dùng CSS Highlight API: Chrome để lại vệt cũ trên lớp chữ PDF)
  const hoverBox = useRef<HTMLDivElement>(null)
  function clearHover() {
    cancelAnimationFrame(hoverRaf.current)
    if (hoverBox.current) hoverBox.current.style.display = 'none'
  }
  function onMouseMove(e: React.MouseEvent) {
    if (e.buttons) return clearHover()
    const { clientX: x, clientY: y } = e
    const target = e.target as HTMLElement
    cancelAnimationFrame(hoverRaf.current)
    hoverRaf.current = requestAnimationFrame(() => {
      const layer = target.closest?.<HTMLElement>('.textLayer')
      const wb = layer && wordBoundsAt(layer, x, y)
      if (!wb) return clearHover()
      const r = document.createRange()
      r.setStart(wb.node, wb.a)
      r.setEnd(wb.node, wb.b)
      const b = r.getBoundingClientRect()
      const box = hoverBox.current
      if (!box || !b.width) return clearHover()
      Object.assign(box.style, { display: 'block', left: `${b.left - 1}px`, top: `${b.top}px`, width: `${b.width + 2}px`, height: `${b.height}px` })
    })
  }

  // ---------- bấm 1 từ → tra nghĩa; bôi đen → thanh highlight ----------
  function onMouseUp(e: React.MouseEvent) {
    if (e.button !== 0) return
    const s = window.getSelection()
    const target = e.target as HTMLElement
    const pageEl = target.closest<HTMLElement>('.pdf-page')
    const layer = pageEl?.querySelector<HTMLElement>('.textLayer')
    if (!pageEl || !layer) return
    const pageNo = Number(pageEl.dataset.page)

    if (s && !s.isCollapsed) {
      const p = pickSelection(layer, s)
      if (!p) return
      const range = s.getRangeAt(0)
      const rects = selectionRects(range, pageEl)
      const box = range.getBoundingClientRect()
      const host = scroller.current!.getBoundingClientRect()
      setSel({
        picked: p,
        page: pageNo,
        rects,
        x: Math.min(Math.max(box.left + box.width / 2, host.left + 150), host.right - 150),
        y: box.top < host.top + 60 ? box.bottom + 8 : box.top - 8,
        below: box.top < host.top + 60,
      })
      return
    }
    setSel(null)
    const p = pickWordAt(layer, e.clientX, e.clientY)
    if (p && p.term) setPanel({ type: 'lookup', picked: { ...p, page: pageNo } })
  }

  async function addHighlight(color: HighlightColor, withNote = false) {
    if (!sel) return
    const now = Date.now()
    const id = await db.annotations.add({
      bookId,
      page: sel.page,
      quote: sel.picked.term,
      color,
      rects: sel.rects,
      note: '',
      createdAt: now,
      updatedAt: now,
    })
    window.getSelection()?.removeAllRanges()
    setSel(null)
    if (withNote) setPanel({ type: 'notes', mode: 'highlights', focusId: id as number })
  }

  function lookupSelection() {
    if (!sel) return
    setPanel({ type: 'lookup', picked: { ...sel.picked, page: sel.page } })
    window.getSelection()?.removeAllRanges()
    setSel(null)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea')) return
      if (e.key === 'Escape') {
        setSel(null)
        setPanel(null)
      }
      if (e.key === 'ArrowRight' || e.key === 'PageDown') goTo(page + 1)
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') goTo(page - 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (!book) return <div className="center muted">Đang mở sách…</div>
  const total = doc?.numPages ?? book.numPages
  const section = [...sections].reverse().find((s) => s.page <= page)

  return (
    <div className={`reader ${panel ? 'with-panel' : ''}`}>
      <div className="reader-bar">
        <button className="btn ghost" onClick={onBack}>← Thư viện</button>
        <div className="reader-title" title={book.title}>
          {book.title}
          {section && <span className="reader-section"> · {section.title}</span>}
        </div>
        <div className="reader-tools">
          <button className="icon-btn" onClick={() => goTo(page - 1)} title="Trang trước">‹</button>
          <span className="page-ind">
            <input
              key={page}
              defaultValue={page}
              onKeyDown={(e) => e.key === 'Enter' && goTo(Number((e.target as HTMLInputElement).value))}
            />
            / {total}
          </span>
          <button className="icon-btn" onClick={() => goTo(page + 1)} title="Trang sau">›</button>
          <span className="sep" />
          <button className="icon-btn" onClick={() => zoom(scale - 0.15)} title="Thu nhỏ">−</button>
          <span className="zoom-ind">{Math.round(scale * 100)}%</span>
          <button className="icon-btn" onClick={() => zoom(scale + 0.15)} title="Phóng to">＋</button>
          <span className="sep" />
          <button
            className={`btn small ${panel?.type === 'gloss' ? 'saved' : ''}`}
            onClick={() => setPanel(panel?.type === 'gloss' ? null : { type: 'gloss' })}
            title="Từ khó đã tra sẵn – bấm vào từ là hiện nghĩa ngay"
          >
            ⚡ Tra sẵn{glossStatus ? ' ⏳' : ''}
          </button>
          <button
            className={`btn small ${panel?.type === 'quiz' ? 'saved' : ''}`}
            onClick={() => setPanel(panel?.type === 'quiz' ? null : { type: 'quiz' })}
            title="Quiz kiểm tra & tiến độ từng chặng đọc"
          >
            🎯 Quiz{bgStatus ? ' ⏳' : ''}
          </button>
          <button
            className={`btn small ${panel?.type === 'notes' && panel.mode === 'highlights' ? 'saved' : ''}`}
            onClick={() => setPanel(panel?.type === 'notes' && panel.mode === 'highlights' ? null : { type: 'notes', mode: 'highlights' })}
            title="Các đoạn bạn đã highlight trong sách này"
          >
            🖍 Highlight{hlCount ? ` (${hlCount})` : ''}
          </button>
          <button
            className={`btn small ${panel?.type === 'notes' && panel.mode === 'notes' ? 'saved' : ''}`}
            onClick={() => setPanel(panel?.type === 'notes' && panel.mode === 'notes' ? null : { type: 'notes', mode: 'notes' })}
            title="Ghi chú suy nghĩ của bạn theo từng mục/chương"
          >
            📝 Ghi chú{noteCount ? ` (${noteCount})` : ''}
          </button>
        </div>
      </div>
      <div className="progress-line"><div style={{ width: `${(page / total) * 100}%` }} /></div>

      <div className="reader-main">
        <div
          className="pages"
          ref={scroller}
          onScroll={onScroll}
          onMouseUp={onMouseUp}
          onMouseMove={onMouseMove}
          onMouseLeave={clearHover}
          onMouseDown={() => setSel(null)}
        >
          <div ref={hoverBox} className="hover-word-box" />
          {doc && scale > 0 ? (
            Array.from({ length: doc.numPages }, (_, i) => (
              <PageView
                key={i + 1}
                doc={doc}
                pageNumber={i + 1}
                scale={scale}
                baseSize={baseSize}
                savedTerms={savedTerms}
                highlights={annsByPage.get(i + 1) ?? EMPTY}
                flashId={flashId}
              />
            ))
          ) : (
            <div className="center muted">Đang tải PDF…</div>
          )}
        </div>

        {panel?.type === 'lookup' && (
          <LookupPanel
            key={panel.picked.term + panel.picked.sentence}
            picked={panel.picked}
            bookId={bookId}
            bookTitle={book.title}
            doc={doc}
            onClose={() => setPanel(null)}
          />
        )}
        {panel?.type === 'notes' && (
          <NotesPanel
            bookId={bookId}
            bookTitle={book.title}
            sections={sections}
            currentPage={page}
            focusId={panel.focusId}
            mode={panel.mode}
            key={panel.mode}
            onJump={jumpTo}
            onClose={() => setPanel(null)}
          />
        )}
        {panel?.type === 'gloss' && (
          <GlossaryPanel
            bookId={bookId}
            bookTitle={book.title}
            doc={doc}
            currentPage={page}
            numPages={total}
            bgStatus={glossStatus}
            onGoTo={(p) => goTo(p)}
            onClose={() => setPanel(null)}
          />
        )}
        {panel?.type === 'quiz' && (
          <QuizPanel
            bookId={bookId}
            bookTitle={book.title}
            doc={doc}
            units={units}
            currentPage={page}
            startKey={panel.startKey}
            bgStatus={bgStatus}
            onGoTo={(p) => goTo(p)}
            onClose={() => setPanel(null)}
          />
        )}
      </div>

      {justFinished && panel?.type !== 'quiz' && !sel && (
        <div className="finish-chip">
          <span>✓ Vừa đọc xong <b>{justFinished.title}</b> <span className="muted">(tr. {justFinished.from}{justFinished.to > justFinished.from ? `–${justFinished.to}` : ''})</span></span>
          <button
            className="btn primary small"
            onClick={() => {
              setPanel({ type: 'quiz', startKey: justFinished.key })
              setJustFinished(null)
            }}
          >
            🎯 Làm quiz
          </button>
          <button
            className="icon-btn"
            title="Để sau"
            onClick={() => {
              dismissed.current.add(justFinished.key)
              setJustFinished(null)
            }}
          >
            ✕
          </button>
        </div>
      )}

      {sel && (
        <div
          className={`sel-toolbar ${sel.below ? 'below' : ''}`}
          style={{ left: sel.x, top: sel.y }}
          onMouseDown={(e) => e.preventDefault()}
        >
          {HIGHLIGHT_COLORS.map((c) => (
            <button
              key={c.id}
              className="color-dot"
              style={{ background: c.fill, borderColor: c.dot }}
              title={`Highlight ${c.label}`}
              onClick={() => addHighlight(c.id)}
            />
          ))}
          <span className="sep light" />
          <button className="tb-btn" onClick={() => addHighlight('yellow', true)} title="Highlight + viết nhận xét ngắn cho đoạn này">💬 Nhận xét</button>
          <button className="tb-btn" onClick={lookupSelection} title="Giải thích cụm từ/câu này">🔍 Tra nghĩa</button>
        </div>
      )}

      {!panel && !sel && !justFinished && <div className="hint">Bấm 1 từ để tra nghĩa · Bôi đen 1 đoạn để highlight / ghi chú</div>}
    </div>
  )
}
