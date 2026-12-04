import { useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, setSetting } from '../lib/db'
import type { PDFDocumentProxy } from '../lib/pdf'
import { exportGlossary, getGlossDaily, glossaryStats, importGlossary, prefetchPage } from '../lib/glossary'
import { downloadText } from '../lib/srs'

interface Props {
  bookId: number
  bookTitle: string
  doc: PDFDocumentProxy | null
  currentPage: number
  numPages: number
  bgStatus?: string
  onGoTo: (page: number) => void
  onClose: () => void
}

/** Khung "Tra sẵn": từ điển các từ khó đã tra trước, tự tra nền mỗi ngày, nhập/xuất JSON. */
export function GlossaryPanel({ bookId, bookTitle, doc, currentPage, numPages, bgStatus, onGoTo, onClose }: Props) {
  const daily = useLiveQuery(getGlossDaily, [])
  const stats = useLiveQuery(() => glossaryStats(bookId), [bookId])
  const here = useLiveQuery(() => db.glossary.where('[bookId+page]').equals([bookId, currentPage]).toArray(), [bookId, currentPage])
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  async function runPage() {
    if (!doc) return
    setMsg('')
    try {
      const n = await prefetchPage(doc, bookId, bookTitle, currentPage, (s) => setBusy(s))
      setMsg(`✓ Trang ${currentPage}: thêm ${n} từ.`)
    } catch (e) {
      setMsg(`Nguồn AI đang bận/lỗi: ${(e as Error).message}. Thử lại sau, hoặc nhờ Claude soạn file từ điển rồi nhập ⤒.`)
    }
    setBusy('')
  }

  async function doImport(f: File) {
    try {
      const n = await importGlossary(bookId, await f.text())
      setMsg(`✓ Đã nhập ${n} từ.`)
    } catch (e) {
      setMsg(`Không nhập được: ${(e as Error).message}`)
    }
  }

  const done = stats?.donePages ?? new Set<number>()
  const ahead = Array.from({ length: Math.min(12, numPages - currentPage + 1) }, (_, i) => currentPage + i)

  return (
    <aside className="side-panel">
      <header className="panel-head">
        <div>
          <div className="panel-title">⚡ Từ tra sẵn</div>
          <div className="muted small">{stats?.terms ?? 0} từ ở {stats?.pages ?? 0} trang · bấm vào từ là hiện ngay</div>
        </div>
        <div className="lookup-actions">
          <button
            className="icon-btn"
            title="Xuất từ điển (JSON)"
            disabled={!stats?.terms}
            onClick={async () => downloadText(`medreader-tu-dien-${bookId}.json`, await exportGlossary(bookId, bookTitle))}
          >⤓</button>
          <button className="icon-btn" title="Nhập từ điển từ file JSON" onClick={() => fileRef.current?.click()}>⤒</button>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void doImport(f)
            e.target.value = ''
          }} />
          <button className="icon-btn" title="Đóng" onClick={onClose}>✕</button>
        </div>
      </header>

      <div className="panel-body">
        {msg && <div className="banner-in" onClick={() => setMsg('')}>{msg}</div>}

        {daily && (
          <div className="daily-box">
            <label className="daily-row">
              <input type="checkbox" checked={daily.on} onChange={(e) => setSetting('glossAuto', e.target.checked ? 'on' : 'off')} />
              <span>Mỗi ngày tự tra sẵn từ khó ở các trang sắp đọc</span>
            </label>
            <div className="daily-row muted small">
              Tối đa
              <select value={daily.limit} onChange={(e) => setSetting('glossDailyPages', e.target.value)}>
                {[2, 4, 6, 10, 20].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
              trang/ngày · hôm nay đã tra {daily.used}
            </div>
            {(bgStatus || busy) && <div className="daily-row small"><span className="dot" /> {busy || bgStatus}</div>}
          </div>
        )}

        <h4 className="gl-h">Các trang sắp đọc</h4>
        <div className="gl-pages">
          {ahead.map((p) => (
            <button key={p} className={`gl-page ${done.has(p) ? 'done' : ''} ${p === currentPage ? 'cur' : ''}`} onClick={() => onGoTo(p)}
              title={done.has(p) ? 'Đã tra sẵn' : 'Chưa tra sẵn'}>
              {p}
            </button>
          ))}
        </div>

        <h4 className="gl-h">
          Trang {currentPage}: {here?.length ?? 0} từ
          <button className="btn small" disabled={!!busy || !doc} onClick={runPage}>⚡ Tra sẵn trang này</button>
        </h4>
        <div className="gl-list">
          {here?.sort((a, b) => a.term.localeCompare(b.term)).map((e) => (
            <div key={e.key} className="gl-item">
              <strong>{e.term}</strong>
              {e.explanation.isAbbreviation && e.explanation.abbrFullEn && <span className="muted"> = {e.explanation.abbrFullEn}</span>}
              <div className="small">{e.explanation.meaningVi}</div>
            </div>
          ))}
          {here?.length === 0 && <p className="muted small">Chưa có từ nào tra sẵn ở trang này.</p>}
        </div>
      </div>
    </aside>
  )
}
