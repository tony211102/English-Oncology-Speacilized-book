import { useLiveQuery } from 'dexie-react-hooks'
import { State } from 'ts-fsrs'
import { db } from '../lib/db'
import { speak } from '../lib/tts'
import { cardsToAnkiTsv, countDueToday, downloadText } from '../lib/srs'

const STATE_LABEL: Record<number, string> = {
  [State.New]: 'Mới',
  [State.Learning]: 'Đang học',
  [State.Review]: 'Ôn tập',
  [State.Relearning]: 'Học lại',
}

function dueLabel(due: Date | string) {
  const d = new Date(due)
  const days = Math.round((d.getTime() - Date.now()) / 86400000)
  if (d.getTime() <= Date.now()) return 'đến hạn'
  if (days <= 0) return 'hôm nay'
  if (days === 1) return 'ngày mai'
  return `${days} ngày nữa`
}

/** Danh sách flashcard đã lưu + nút ôn theo lịch FSRS + xuất Anki. */
export function CardsList({ onReview }: { onReview: () => void }) {
  const cards = useLiveQuery(() => db.cards.orderBy('createdAt').reverse().toArray(), [])
  const books = useLiveQuery(() => db.books.toArray(), [])
  const title = (id: number) => books?.find((b) => b.id === id)?.title ?? ''
  const due = cards ? countDueToday(cards) : 0
  const newCount = cards?.filter((c) => c.fsrs.state === State.New).length ?? 0

  const exportAnki = () => {
    if (!cards?.length) return
    const stamp = new Date().toISOString().slice(0, 10)
    downloadText(`medreader-anki-${stamp}.txt`, cardsToAnkiTsv(cards, title))
  }

  return (
    <div className="cards">
      <h2>Flashcard <span className="muted">({cards?.length ?? 0})</span></h2>

      {!!cards?.length && (
        <div className="review-bar">
          <div>
            <div className="rb-num">{due}</div>
            <div className="muted small">thẻ cần ôn hôm nay{newCount ? ` (gồm ${newCount} thẻ mới)` : ''}</div>
          </div>
          <span className="spacer" />
          <button className="btn" onClick={exportAnki} title="Tải file .txt rồi mở Anki → File → Import">
            ⤓ Xuất Anki
          </button>
          <button className="btn primary" disabled={!due} onClick={onReview}>
            Ôn ngay →
          </button>
        </div>
      )}

      {cards?.length === 0 && <p className="muted">Chưa có thẻ nào. Khi đọc, bấm vào từ rồi chọn "Lưu vào flashcard".</p>}
      <div className="card-list">
        {cards?.map((c) => (
          <div key={c.id} className="fc">
            <div className="fc-head">
              <strong>{c.term}</strong>
              <span className="ipa">{c.explanation.ipa}</span>
              <button className="icon-btn" onClick={() => speak(c.term)}>🔊</button>
              <span className="spacer" />
              <span className="pill">{STATE_LABEL[c.fsrs.state]} · {dueLabel(c.fsrs.due)}</span>
              <button className="link-btn danger" onClick={() => confirm(`Xoá thẻ "${c.term}"?`) && db.cards.delete(c.id!)}>Xoá</button>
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
