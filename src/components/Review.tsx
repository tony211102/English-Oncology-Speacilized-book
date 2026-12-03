import { useCallback, useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type Flashcard } from '../lib/db'
import { dueCards, GRADES, gradeCard, previewIntervals } from '../lib/srs'
import { speak } from '../lib/tts'
import type { Grade } from 'ts-fsrs'

/** Tô đậm từ cần học trong câu gốc. */
function Sentence({ text, term }: { text: string; term: string }) {
  const i = text.toLowerCase().indexOf(term.toLowerCase())
  if (i < 0) return <>{text}</>
  return (
    <>
      {text.slice(0, i)}
      <mark className="term-mark">{text.slice(i, i + term.length)}</mark>
      {text.slice(i + term.length)}
    </>
  )
}

/** Màn hình ôn flashcard theo lịch FSRS. Phím tắt: Space = lật thẻ, 1–4 = chấm điểm. */
export function Review({ onExit }: { onExit: () => void }) {
  const [queue, setQueue] = useState<Flashcard[] | null>(null)
  const [shown, setShown] = useState(false)
  const [doneCount, setDoneCount] = useState(0)
  const books = useLiveQuery(() => db.books.toArray(), [])
  const title = (id: number) => books?.find((b) => b.id === id)?.title ?? ''

  useEffect(() => {
    dueCards().then(setQueue)
  }, [])

  const card = queue?.[0]
  const intervals = useMemo(() => (card ? previewIntervals(card) : {}), [card])

  const rate = useCallback(
    async (g: Grade) => {
      if (!card || !shown) return
      const next = await gradeCard(card, g)
      setShown(false)
      setDoneCount((n) => n + 1)
      // Thẻ "Quên"/đang học lại sẽ đến hạn trong vài phút → đưa xuống cuối hàng đợi để ôn lại ngay buổi này.
      const soon = new Date(next.due).getTime() - Date.now() < 20 * 60000
      setQueue((q) => {
        const rest = (q ?? []).slice(1)
        return soon ? [...rest, { ...card, fsrs: next }] : rest
      })
    },
    [card, shown],
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return
      if (e.code === 'Space' || e.key === 'Enter') {
        e.preventDefault()
        if (!shown) setShown(true)
        else rate(GRADES[2].grade)
      } else if (shown) {
        const g = GRADES.find((x) => x.key === e.key)
        if (g) rate(g.grade)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [shown, rate])

  useEffect(() => {
    if (shown && card) speak(card.term)
  }, [shown, card])

  if (!queue) return <div className="center muted">Đang tải…</div>

  if (!card)
    return (
      <div className="review">
        <div className="review-done">
          <div className="big">🎉</div>
          <h2>{doneCount ? `Xong! Đã ôn ${doneCount} lượt.` : 'Hôm nay không còn thẻ nào cần ôn.'}</h2>
          <p className="muted">Thẻ sẽ tự xuất hiện lại khi đến hạn (thuật toán FSRS).</p>
          <button className="btn primary" onClick={onExit}>Về danh sách thẻ</button>
        </div>
      </div>
    )

  const e = card.explanation
  return (
    <div className="review">
      <div className="review-top">
        <button className="link-btn" onClick={onExit}>← Thoát</button>
        <span className="spacer" />
        <span className="muted small">Còn {queue.length} thẻ · đã ôn {doneCount}</span>
      </div>

      <div className="review-card">
        <div className="rc-term">{card.term}</div>
        <blockquote className="rc-sentence">
          <Sentence text={card.sentence} term={card.term} />
        </blockquote>
        <div className="muted small">{title(card.bookId)} · trang {card.page}</div>

        {!shown ? (
          <button className="btn primary rc-show" onClick={() => setShown(true)}>
            Hiện nghĩa <span className="kbd">Space</span>
          </button>
        ) : (
          <div className="rc-back">
            <div className="rc-ipa">
              <span className="ipa">{e.ipa}</span>
              {e.partOfSpeech && <span className="muted"> · {e.partOfSpeech}</span>}
              <button className="icon-btn" onClick={() => speak(card.term)} title="Phát âm">🔊</button>
            </div>
            {e.isAbbreviation && e.abbrFullEn && (
              <div className="rc-abbr">
                <strong>{e.abbrFullEn}</strong>
                {e.abbrFullVi && <> = {e.abbrFullVi}</>}
              </div>
            )}
            <div className="rc-meaning">
              <strong>{e.meaningVi}</strong> <span className="muted">· {e.meaningEn}</span>
            </div>
            {e.contextVi && <p className="rc-context">{e.contextVi}</p>}
            {e.sentenceVi && <p className="rc-trans muted">{e.sentenceVi}</p>}
          </div>
        )}
      </div>

      {shown && (
        <div className="grade-row">
          {GRADES.map((g) => (
            <button key={g.grade} className={`grade-btn ${g.cls}`} onClick={() => rate(g.grade)}>
              <span className="g-label">{g.vi}</span>
              <span className="g-int">{intervals[g.grade]}</span>
              <span className="kbd">{g.key}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
