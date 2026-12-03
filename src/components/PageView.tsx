import { useEffect, useRef, useState } from 'react'
import { pdfjs, type PDFDocumentProxy } from '../lib/pdf'
import { HIGHLIGHT_COLORS, type Annotation } from '../lib/db'

interface Props {
  doc: PDFDocumentProxy
  pageNumber: number
  scale: number
  baseSize: { width: number; height: number }
  /** Từ đã lưu flashcard (chữ thường) – sẽ được gạch chân */
  savedTerms: Set<string>
  /** Các highlight của trang này */
  highlights: Annotation[]
  /** highlight đang được chọn trong bảng ghi chú – nhấp nháy để dễ thấy */
  flashId?: number
}

const fillOf = (c?: string) => HIGHLIGHT_COLORS.find((h) => h.id === c)?.fill ?? HIGHLIGHT_COLORS[0].fill

/** Một trang PDF: ảnh trang (canvas) + lớp highlight + lớp chữ trong suốt để bấm/bôi đen. Chỉ vẽ khi gần màn hình. */
export function PageView({ doc, pageNumber, scale, baseSize, savedTerms, highlights, flashId }: Props) {
  const wrap = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const textRef = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const [rendered, setRendered] = useState(0)

  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { rootMargin: '1200px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  useEffect(() => {
    if (!visible) return
    let cancelled = false
    let renderTask: { cancel: () => void } | null = null
    let textLayer: { cancel: () => void } | null = null
    ;(async () => {
      const page = await doc.getPage(pageNumber)
      if (cancelled) return
      const viewport = page.getViewport({ scale })
      const canvas = canvasRef.current!
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5)
      canvas.width = Math.floor(viewport.width * dpr)
      canvas.height = Math.floor(viewport.height * dpr)
      canvas.style.width = `${viewport.width}px`
      canvas.style.height = `${viewport.height}px`
      const task = page.render({
        canvas,
        viewport,
        transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
      })
      renderTask = task
      const tl = textRef.current!
      tl.replaceChildren()
      const layer = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: tl, viewport })
      textLayer = layer
      try {
        await Promise.all([task.promise, layer.render()])
        if (!cancelled) setRendered((n) => n + 1)
      } catch {
        /* bị huỷ do cuộn/zoom – bỏ qua */
      }
    })()
    return () => {
      cancelled = true
      renderTask?.cancel()
      textLayer?.cancel()
    }
  }, [doc, pageNumber, scale, visible])

  // Gạch chân các từ đã lưu flashcard
  useEffect(() => {
    const tl = textRef.current
    if (!tl) return
    tl.querySelectorAll('.saved-term').forEach((s) => s.classList.remove('saved-term'))
    if (!savedTerms.size) return
    const patterns = [...savedTerms]
      .filter((t) => t.length > 1)
      .map((t) => new RegExp(`(^|[^\\p{L}])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}]|$)`, 'iu'))
    for (const span of tl.querySelectorAll<HTMLSpanElement>('span')) {
      if (span.childElementCount) continue
      const t = span.textContent ?? ''
      if (patterns.some((p) => p.test(t))) span.classList.add('saved-term')
    }
  }, [savedTerms, rendered])

  const w = baseSize.width * scale
  const h = baseSize.height * scale
  return (
    <div
      ref={wrap}
      className="pdf-page"
      data-page={pageNumber}
      style={{ width: w, height: h, ['--scale-factor' as string]: scale, ['--total-scale-factor' as string]: scale }}
    >
      {visible ? (
        <>
          <canvas ref={canvasRef} />
          <div className="hl-layer">
            {highlights.map((a) =>
              a.rects?.map((r, i) => (
                <div
                  key={`${a.id}-${i}`}
                  className={`hl ${flashId === a.id ? 'flash' : ''}`}
                  data-ann={a.id}
                  style={{
                    left: `${r.x * 100}%`,
                    top: `${r.y * 100}%`,
                    width: `${r.w * 100}%`,
                    height: `${r.h * 100}%`,
                    background: fillOf(a.color),
                  }}
                />
              )),
            )}
          </div>
          <div ref={textRef} className="textLayer" />
          {highlights.some((a) => a.note.trim()) && (
            <div className="note-pins">
              {highlights
                .filter((a) => a.note.trim() && a.rects?.length)
                .map((a) => (
                  <span
                    key={a.id}
                    className="note-pin"
                    data-ann={a.id}
                    title={a.note}
                    style={{ top: `${a.rects![0].y * 100}%` }}
                  >
                    📝
                  </span>
                ))}
            </div>
          )}
        </>
      ) : (
        <div className="page-placeholder">Trang {pageNumber}</div>
      )}
      <span className="page-num">{pageNumber}</span>
    </div>
  )
}
