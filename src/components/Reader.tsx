import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../lib/db'
import { openPdf, type PDFDocumentProxy } from '../lib/pdf'
import { pickSelection, pickWordAt, type Picked } from '../lib/textContext'
import { PageView } from './PageView'
import { LookupPanel } from './LookupPanel'

export function Reader({ bookId, onBack }: { bookId: number; onBack: () => void }) {
  const book = useLiveQuery(() => db.books.get(bookId), [bookId])
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [baseSize, setBaseSize] = useState({ width: 612, height: 792 })
  const [scale, setScale] = useState(0)
  const [page, setPage] = useState(1)
  const [picked, setPicked] = useState<(Picked & { page: number }) | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const restored = useRef(false)

  const cards = useLiveQuery(() => db.cards.where('bookId').equals(bookId).toArray(), [bookId])
  const savedTerms = useMemo(() => new Set((cards ?? []).map((c) => c.termLower)), [cards])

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
    setScale(Math.min(1.8, Math.max(0.8, (w - 48) / baseSize.width)))
  }, [doc, baseSize, scale])

  // Mở lại đúng trang đang đọc dở
  useEffect(() => {
    if (!doc || !scale || !book || restored.current) return
    restored.current = true
    const target = scroller.current?.querySelector(`[data-page="${book.lastPage || 1}"]`)
    target?.scrollIntoView({ block: 'start' })
  }, [doc, scale, book])

  // Theo dõi trang hiện tại
  const onScroll = useCallback(() => {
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
    const t = setTimeout(() => db.books.update(bookId, { lastPage: page }), 400)
    return () => clearTimeout(t)
  }, [page, bookId])

  // Giữ vị trí trang khi zoom
  function zoom(next: number) {
    const keep = page
    setScale(Math.round(Math.min(3, Math.max(0.5, next)) * 100) / 100)
    requestAnimationFrame(() =>
      scroller.current?.querySelector(`[data-page="${keep}"]`)?.scrollIntoView({ block: 'start' }),
    )
  }

  function goTo(n: number) {
    const p = Math.min(doc?.numPages ?? 1, Math.max(1, n))
    scroller.current?.querySelector(`[data-page="${p}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }

  // Bấm 1 từ hoặc bôi đen cụm từ
  function onMouseUp(e: React.MouseEvent) {
    if (e.button !== 0) return
    const sel = window.getSelection()
    const target = e.target as HTMLElement
    const pageEl = target.closest<HTMLElement>('.pdf-page')
    const layer = pageEl?.querySelector<HTMLElement>('.textLayer')
    if (!pageEl || !layer) return
    const pageNo = Number(pageEl.dataset.page)
    let p: Picked | null = null
    if (sel && !sel.isCollapsed) p = pickSelection(layer, sel)
    else p = pickWordAt(layer, e.clientX, e.clientY)
    if (p && p.term) setPicked({ ...p, page: pageNo })
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea')) return
      if (e.key === 'Escape') setPicked(null)
      if (e.key === 'ArrowRight' || e.key === 'PageDown') goTo(page + 1)
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') goTo(page - 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (!book) return <div className="center muted">Đang mở sách…</div>
  const total = doc?.numPages ?? book.numPages

  return (
    <div className={`reader ${picked ? 'with-panel' : ''}`}>
      <div className="reader-bar">
        <button className="btn ghost" onClick={onBack}>← Thư viện</button>
        <div className="reader-title" title={book.title}>{book.title}</div>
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
        </div>
      </div>
      <div className="progress-line"><div style={{ width: `${(page / total) * 100}%` }} /></div>

      <div className="reader-main">
        <div className="pages" ref={scroller} onScroll={onScroll} onMouseUp={onMouseUp}>
          {doc && scale > 0 ? (
            Array.from({ length: doc.numPages }, (_, i) => (
              <PageView
                key={i + 1}
                doc={doc}
                pageNumber={i + 1}
                scale={scale}
                baseSize={baseSize}
                savedTerms={savedTerms}
              />
            ))
          ) : (
            <div className="center muted">Đang tải PDF…</div>
          )}
        </div>
        {picked && (
          <LookupPanel picked={picked} bookId={bookId} bookTitle={book.title} onClose={() => setPicked(null)} />
        )}
      </div>
      {!picked && (
        <div className="hint">Bấm vào một từ hoặc bôi đen cụm từ để xem nghĩa</div>
      )}
    </div>
  )
}
