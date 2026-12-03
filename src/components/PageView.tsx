import { useEffect, useRef, useState } from 'react'
import { pdfjs, type PDFDocumentProxy } from '../lib/pdf'

interface Props {
  doc: PDFDocumentProxy
  pageNumber: number
  scale: number
  baseSize: { width: number; height: number }
  /** Từ đã lưu flashcard (chữ thường) – sẽ được gạch chân */
  savedTerms: Set<string>
}

/** Một trang PDF: ảnh trang (canvas) + lớp chữ trong suốt để bấm/bôi đen. Chỉ vẽ khi trang gần màn hình. */
export function PageView({ doc, pageNumber, scale, baseSize, savedTerms }: Props) {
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
    for (const span of tl.querySelectorAll<HTMLSpanElement>('span')) {
      if (span.childElementCount) continue
      const t = (span.textContent ?? '').toLowerCase()
      for (const term of savedTerms) {
        if (term.length > 2 && new RegExp(`(^|[^\\p{L}])${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}]|$)`, 'u').test(t)) {
          span.classList.add('saved-term')
          break
        }
      }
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
          <div ref={textRef} className="textLayer" />
        </>
      ) : (
        <div className="page-placeholder">Trang {pageNumber}</div>
      )}
      <span className="page-num">{pageNumber}</span>
    </div>
  )
}
