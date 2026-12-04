import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, newFsrsCard, type Explanation } from '../lib/db'
import { askAboutPassage, explainTerm } from '../lib/gemini'
import { speak } from '../lib/tts'
import type { Picked } from '../lib/textContext'
import type { PDFDocumentProxy } from '../lib/pdf'
import { findDefinition, looksLikeAbbreviation } from '../lib/abbr'
import { addEntry, findPrefetched } from '../lib/glossary'

interface Props {
  picked: Picked & { page: number }
  bookId: number
  bookTitle: string
  doc: PDFDocumentProxy | null
  onClose: () => void
}

function HighlightSentence({ sentence, term }: { sentence: string; term: string }) {
  const i = sentence.toLowerCase().indexOf(term.toLowerCase())
  if (i < 0) return <>{sentence}</>
  return (
    <>
      {sentence.slice(0, i)}
      <mark>{sentence.slice(i, i + term.length)}</mark>
      {sentence.slice(i + term.length)}
    </>
  )
}

export function LookupPanel({ picked, bookId, bookTitle, doc, onClose }: Props) {
  const [data, setData] = useState<Explanation | null>(null)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState('')
  const [asking, setAsking] = useState(false)
  const [status, setStatus] = useState('')
  /** nghĩa đang hiện lấy từ từ điển tra sẵn (null = tra trực tiếp) */
  const [pre, setPre] = useState<{ page: number; sameSentence: boolean } | null>(null)
  const [live, setLive] = useState(false) // người đọc bấm "Tra theo đúng câu này"

  const termLower = picked.term.toLowerCase()
  const saved = useLiveQuery(() => db.cards.where('termLower').equals(termLower).first(), [termLower])

  useEffect(() => {
    let alive = true
    setData(null)
    setError('')
    setAnswer('')
    setStatus('')
    setPre(null)
    ;(async () => {
      if (!live) {
        const hit = await findPrefetched(bookId, picked.term, picked.sentence, picked.page)
        if (hit) {
          if (alive) {
            setData(hit.entry.explanation)
            setPre({ page: hit.entry.page, sameSentence: hit.sameSentence })
          }
          return
        }
      }
      const definitionHint =
        doc && looksLikeAbbreviation(picked.term) ? await findDefinition(doc, picked.term).catch(() => undefined) : undefined
      const r = await explainTerm(
        picked.term,
        picked.sentence,
        bookTitle,
        { passage: picked.passage, definitionHint },
        (s) => alive && setStatus(s),
      )
      if (alive) setData(r)
      void addEntry(bookId, picked.page, picked.term, picked.sentence, r) // lần sau bấm lại (kể cả trang khác) hiện ngay
    })().catch((e: Error) => alive && setError(e.message))
    return () => {
      alive = false
    }
  }, [picked.term, picked.sentence, picked.passage, picked.page, bookId, bookTitle, doc, retry, live])

  async function save() {
    if (!data || saved) return
    await db.cards.add({
      bookId,
      page: picked.page,
      term: picked.term,
      termLower,
      sentence: picked.sentence,
      explanation: data,
      fsrs: newFsrsCard(),
      createdAt: Date.now(),
    })
  }

  async function unsave() {
    if (saved?.id) await db.cards.delete(saved.id)
  }

  async function ask(e: React.FormEvent) {
    e.preventDefault()
    if (!question.trim()) return
    setAsking(true)
    setAnswer('')
    try {
      setAnswer(await askAboutPassage(question.trim(), picked.passage, bookTitle))
    } catch (err) {
      setAnswer('⚠︎ ' + (err as Error).message)
    } finally {
      setAsking(false)
    }
  }

  return (
    <aside className="lookup">
      <header className="lookup-head">
        <div>
          <div className="lookup-term">{picked.term}</div>
          {data && (
            <div className="lookup-sub">
              <span className="ipa">{data.ipa}</span>
              <span className="pos">{data.partOfSpeech}</span>
              {data.lemma && data.lemma.toLowerCase() !== termLower && <span className="pos">gốc: {data.lemma}</span>}
            </div>
          )}
        </div>
        <div className="lookup-actions">
          <button className="icon-btn" title="Phát âm" onClick={() => speak(picked.term)}>🔊</button>
          <button className="icon-btn" title="Phát âm chậm" onClick={() => speak(picked.term, 0.6)}>🐢</button>
          <button className="icon-btn" title="Đóng (Esc)" onClick={onClose}>✕</button>
        </div>
      </header>

      <div className="lookup-body">
        {!data && !error && (
          <div className="loading">
            <span className="dot" />
            <span className="dot" />
            <span className="dot" />
            <span>{status || 'Đang hỏi AI…'}</span>
          </div>
        )}
        {error && (
          <div className="error">
            {error}
            <button className="btn small" onClick={() => setRetry((n) => n + 1)}>Thử lại</button>
          </div>
        )}

        {data && (
          <>
            {pre && (
              <div className={`prefetch-note ${pre.sameSentence ? '' : 'warn'}`}>
                ⚡ Nghĩa tra sẵn{pre.page !== picked.page ? ` (từ trang ${pre.page})` : ''}
                {!pre.sameSentence && ' – tra cho một câu khác, nghĩa trong câu này có thể hơi khác'}
                <button className="link-btn" onClick={() => setLive(true)}>Tra lại theo đúng câu này</button>
              </div>
            )}
            {data.isAbbreviation && data.abbrFullEn && (
              <section className="abbr">
                <div className="abbr-label">Viết tắt của</div>
                <div className="abbr-en">
                  <strong>{picked.term}</strong> = {data.abbrFullEn}
                  <button className="icon-btn" title="Đọc dạng đầy đủ" onClick={() => speak(data.abbrFullEn!)}>🔊</button>
                </div>
                {data.abbrFullVi && <div className="abbr-vi">{data.abbrFullVi}</div>}
              </section>
            )}
            <section className="meaning">
              <div className="row">
                <span className="flag">VI</span>
                <strong>{data.meaningVi}</strong>
              </div>
              <div className="row">
                <span className="flag">EN</span>
                <span>{data.meaningEn}</span>
              </div>
            </section>

            <section>
              <h4>{pre && !pre.sameSentence ? 'Trong ngữ cảnh (câu đã tra sẵn)' : 'Trong ngữ cảnh câu này'}</h4>
              <p>{data.contextVi}</p>
              <p className="en">{data.contextEn}</p>
            </section>

            <section className="sentence">
              <h4>
                Câu gốc · trang {picked.page}
                <button className="link-btn" onClick={() => speak(picked.sentence, 0.95)}>🔊 đọc câu</button>
              </h4>
              <blockquote>
                <HighlightSentence sentence={picked.sentence} term={picked.term} />
              </blockquote>
              {pre && !pre.sameSentence ? (
                <p className="muted small">Bản dịch câu chỉ có khi tra theo đúng câu – bấm "Tra lại theo đúng câu này" ở trên.</p>
              ) : (
                <>
                  <p><span className="flag">VI</span> {data.sentenceVi}</p>
                  <p className="en"><span className="flag">EN</span> {data.sentenceEn}</p>
                </>
              )}
            </section>

            {data.source && <div className="source">Nguồn: {data.source}</div>}
            {data.notes && (
              <section className="notes">
                <h4>Lưu ý</h4>
                <p>{data.notes}</p>
              </section>
            )}
          </>
        )}

        <section className="ask">
          <h4>Hỏi thêm về đoạn này</h4>
          <form onSubmit={ask}>
            <textarea
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Vd: Giải thích lại đoạn này đơn giản hơn?"
              rows={2}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) ask(e)
              }}
            />
            <button className="btn small" disabled={asking || !question.trim()}>
              {asking ? 'Đang hỏi…' : 'Hỏi'}
            </button>
          </form>
          {answer && <div className="answer">{answer}</div>}
        </section>
      </div>

      <footer className="lookup-foot">
        {saved ? (
          <button className="btn saved" onClick={unsave} title="Bấm để bỏ khỏi flashcard">
            ✓ Đã lưu flashcard
          </button>
        ) : (
          <button className="btn primary" onClick={save} disabled={!data}>
            ＋ Lưu vào flashcard
          </button>
        )}
      </footer>
    </aside>
  )
}
