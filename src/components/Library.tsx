import { useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../lib/db'
import { openPdf } from '../lib/pdf'

export function Library({ onOpen }: { onOpen: (id: number) => void }) {
  const books = useLiveQuery(() => db.books.orderBy('lastOpenedAt').reverse().toArray(), [])
  const counts = useLiveQuery(async () => {
    const all = await db.cards.toArray()
    const m = new Map<number, number>()
    for (const c of all) m.set(c.bookId, (m.get(c.bookId) ?? 0) + 1)
    return m
  }, [])
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState('')
  const [drag, setDrag] = useState(false)

  async function add(files: FileList | null) {
    if (!files?.length) return
    for (const file of Array.from(files)) {
      if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) continue
      setBusy(`Đang đọc ${file.name}…`)
      try {
        const pdf = await openPdf(file)
        const meta = await pdf.getMetadata().catch(() => null)
        const info = meta?.info as { Title?: string } | undefined
        // kiểm tra PDF có chữ hay không (PDF scan thì không bấm từ được)
        const p = await pdf.getPage(Math.min(2, pdf.numPages))
        const tc = await p.getTextContent()
        const hasText = tc.items.some((it) => 'str' in it && it.str.trim().length > 0)
        const title = file.name.replace(/\.pdf$/i, '').replace(/_/g, ' ') || info?.Title || 'Sách'
        const now = Date.now()
        const id = await db.books.add({
          title,
          fileName: file.name,
          blob: file,
          numPages: pdf.numPages,
          lastPage: 1,
          createdAt: now,
          lastOpenedAt: now,
        })
        void pdf.cleanup()
        if (!hasText) alert(`"${file.name}" có vẻ là PDF scan (ảnh), nên sẽ không bấm tra từ được.`)
        if (files.length === 1) onOpen(id as number)
      } catch (e) {
        alert(`Không mở được ${file.name}: ${(e as Error).message}`)
      }
    }
    setBusy('')
  }

  async function remove(id: number, title: string) {
    if (!confirm(`Xoá "${title}" khỏi thư viện? Flashcard của sách này cũng sẽ bị xoá.`)) return
    await db.cards.where("bookId").equals(id).delete()
    await db.annotations.where("bookId").equals(id).delete()
    await db.progress.where("bookId").equals(id).delete()
    await db.questions.where("bookId").equals(id).delete()
    await db.books.delete(id)
  }

  async function rename(id: number, title: string) {
    const t = prompt('Tên sách:', title)
    if (t && t.trim()) await db.books.update(id, { title: t.trim() })
  }

  return (
    <div className="library">
      <div
        className={`drop ${drag ? 'over' : ''}`}
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault()
          setDrag(true)
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDrag(false)
          add(e.dataTransfer.files)
        }}
      >
        <input ref={input} type="file" accept="application/pdf,.pdf" multiple hidden onChange={(e) => add(e.target.files)} />
        <div className="drop-icon">📄</div>
        <div><strong>{busy || 'Thả file PDF vào đây'}</strong></div>
        {!busy && <div className="muted">hoặc bấm để chọn file · sách chỉ lưu trong trình duyệt này</div>}
      </div>

      <h2>Sách của bạn</h2>
      {books?.length === 0 && <p className="muted">Chưa có sách nào.</p>}
      <div className="book-grid">
        {books?.map((b) => {
          const pct = Math.round(((b.lastPage || 1) / b.numPages) * 100)
          return (
            <div key={b.id} className="book-card" onClick={() => onOpen(b.id!)}>
              <div className="book-spine" />
              <div className="book-info">
                <div className="book-title">{b.title}</div>
                <div className="muted small">
                  Trang {b.lastPage || 1}/{b.numPages} · {counts?.get(b.id!) ?? 0} flashcard
                </div>
                <div className="bar"><div style={{ width: `${pct}%` }} /></div>
              </div>
              <div className="book-menu" onClick={(e) => e.stopPropagation()}>
                <button className="link-btn" onClick={() => rename(b.id!, b.title)}>Đổi tên</button>
                <button className="link-btn danger" onClick={() => remove(b.id!, b.title)}>Xoá</button>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
