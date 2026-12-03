import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../lib/db'
import { speak } from '../lib/tts'

/** Danh sách flashcard đã lưu. (Chế độ ôn tập FSRS sẽ có ở Giai đoạn 2.) */
export function CardsList() {
  const cards = useLiveQuery(() => db.cards.orderBy('createdAt').reverse().toArray(), [])
  const books = useLiveQuery(() => db.books.toArray(), [])
  const title = (id: number) => books?.find((b) => b.id === id)?.title ?? ''

  return (
    <div className="cards">
      <h2>Flashcard <span className="muted">({cards?.length ?? 0})</span></h2>
      <p className="muted small">Chế độ ôn tập theo lịch (FSRS) sẽ có ở Giai đoạn 2.</p>
      {cards?.length === 0 && <p className="muted">Chưa có thẻ nào. Khi đọc, bấm vào từ rồi chọn "Lưu vào flashcard".</p>}
      <div className="card-list">
        {cards?.map((c) => (
          <div key={c.id} className="fc">
            <div className="fc-head">
              <strong>{c.term}</strong>
              <span className="ipa">{c.explanation.ipa}</span>
              <button className="icon-btn" onClick={() => speak(c.term)}>🔊</button>
              <span className="spacer" />
              <button className="link-btn danger" onClick={() => db.cards.delete(c.id!)}>Xoá</button>
            </div>
            <div>{c.explanation.meaningVi} <span className="muted">· {c.explanation.meaningEn}</span></div>
            <blockquote>{c.sentence}</blockquote>
            <div className="muted small">{title(c.bookId)} · trang {c.page}</div>
          </div>
        ))}
      </div>
    </div>
  )
}
