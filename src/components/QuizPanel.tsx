import { useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type ProgressLevel, type QuizQuestion } from '../lib/db'
import type { PDFDocumentProxy } from '../lib/pdf'
import { generateQuiz, LEVELS, levelInfo, progressKey, setLevel, suggestLevel, unitOf, type Unit } from '../lib/quiz'

interface Props {
  bookId: number
  bookTitle: string
  doc: PDFDocumentProxy | null
  units: Unit[]
  currentPage: number
  /** mở thẳng vào quiz của chặng này */
  startKey?: string
  onGoTo: (page: number) => void
  onClose: () => void
}

/** Bộ câu hỏi đã tạo trong phiên này (đóng panel mở lại không mất). */
const sessionQuiz = new Map<string, { questions: QuizQuestion[]; source: string; picks: number[] }>()

const KIND_LABEL: Record<string, string> = { recall: 'Ghi nhớ', understanding: 'Hiểu', clinical: 'Tình huống lâm sàng' }

export function LevelBadge({ level }: { level?: ProgressLevel }) {
  const info = levelInfo(level)
  if (!info) return <span className="lvl none">Chưa đánh giá</span>
  return (
    <span className="lvl" style={{ color: info.color, borderColor: info.color }}>
      {info.label}
    </span>
  )
}

function LevelSelect({ bookId, unit, level }: { bookId: number; unit: Unit; level?: ProgressLevel }) {
  return (
    <select
      className="lvl-select"
      value={level ?? ''}
      title="Tự chọn mức tiến độ"
      onChange={(e) => setLevel(bookId, unit, (e.target.value || undefined) as ProgressLevel | undefined, 'manual')}
    >
      <option value="">— Chưa đánh giá —</option>
      {LEVELS.map((l) => (
        <option key={l.id} value={l.id}>{l.label}</option>
      ))}
    </select>
  )
}

export function QuizPanel({ bookId, bookTitle, doc, units, currentPage, startKey, onGoTo, onClose }: Props) {
  const progress = useLiveQuery(() => db.progress.where('bookId').equals(bookId).toArray(), [bookId])
  const byKey = useMemo(() => new Map((progress ?? []).map((p) => [p.unitKey, p])), [progress])
  const [quizKey, setQuizKey] = useState<string | undefined>(startKey)
  useEffect(() => setQuizKey(startKey), [startKey])

  const current = unitOf(units, currentPage)
  const rated = units.filter((u) => byKey.get(u.key)?.level).length
  const quizUnit = units.find((u) => u.key === quizKey)

  return (
    <aside className="side-panel quiz-panel">
      <header className="panel-head">
        <div>
          <div className="panel-title">🎯 Quiz & tiến độ</div>
          <div className="muted small">{rated}/{units.length} chặng đã đánh giá</div>
        </div>
        <div className="lookup-actions">
          <button className="icon-btn" title="Đóng" onClick={onClose}>✕</button>
        </div>
      </header>

      {quizUnit ? (
        <QuizRun
          key={quizUnit.key}
          bookId={bookId}
          bookTitle={bookTitle}
          doc={doc}
          unit={quizUnit}
          level={byKey.get(quizUnit.key)?.level}
          onGoTo={onGoTo}
          onBack={() => setQuizKey(undefined)}
        />
      ) : (
        <div className="panel-body">
          <LevelBar units={units} byKey={byKey} />
          {current && (
            <div className="unit-current">
              <div className="muted small">Đang đọc · tr. {current.from}{current.to > current.from ? `–${current.to}` : ''}</div>
              <div className="unit-title">{current.title}</div>
              <div className="unit-row">
                <LevelSelect bookId={bookId} unit={current} level={byKey.get(current.key)?.level} />
                <span className="spacer" />
                <button className="btn primary small" onClick={() => setQuizKey(current.key)}>Làm quiz →</button>
              </div>
            </div>
          )}
          <h4 className="units-h">Tất cả chặng</h4>
          <div className="unit-list">
            {units.map((u) => {
              const p = byKey.get(u.key)
              const last = p?.quizHistory.at(-1)
              return (
                <div key={u.key} className={`unit-item ${u.key === current?.key ? 'here' : ''}`}>
                  <button className="unit-go" onClick={() => onGoTo(u.from)} title="Đi tới đoạn này">
                    <span className="unit-pages">tr. {u.from}{u.to > u.from ? `–${u.to}` : ''}</span>
                    <span className="unit-name">{u.title}</span>
                  </button>
                  <div className="unit-row">
                    <LevelBadge level={p?.level} />
                    {last && <span className="muted small">quiz {last.score}/{last.questions.length}</span>}
                    <span className="spacer" />
                    <button className="link-btn" onClick={() => setQuizKey(u.key)}>{last ? 'Làm lại' : 'Quiz'}</button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </aside>
  )
}

function LevelBar({ units, byKey }: { units: Unit[]; byKey: Map<string, { level?: ProgressLevel }> }) {
  const count = (id?: ProgressLevel) => units.filter((u) => byKey.get(u.key)?.level === id).length
  const none = units.length - LEVELS.reduce((n, l) => n + count(l.id), 0)
  return (
    <div className="level-bar-wrap">
      <div className="level-bar">
        {[...LEVELS].reverse().map((l) =>
          count(l.id) ? <div key={l.id} style={{ flex: count(l.id), background: l.color }} title={`${l.label}: ${count(l.id)}`} /> : null,
        )}
        {none > 0 && <div style={{ flex: none, background: 'var(--line)' }} title={`Chưa đánh giá: ${none}`} />}
      </div>
      <div className="level-legend">
        {[...LEVELS].reverse().map((l) => (
          <span key={l.id}><i style={{ background: l.color }} /> {l.label} {count(l.id)}</span>
        ))}
      </div>
    </div>
  )
}

function QuizRun({
  bookId, bookTitle, doc, unit, level, onGoTo, onBack,
}: { bookId: number; bookTitle: string; doc: PDFDocumentProxy | null; unit: Unit; level?: ProgressLevel; onGoTo: (p: number) => void; onBack: () => void }) {
  const ck = progressKey(bookId, unit.key)
  const [quiz, setQuiz] = useState(sessionQuiz.get(ck))
  const [status, setStatus] = useState('')
  const [secs, setSecs] = useState(0)
  useEffect(() => {
    if (!status) return setSecs(0)
    const t = setInterval(() => setSecs((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [status])
  const [error, setError] = useState('')
  // bộ câu hỏi đã làm xong từ trước (trong phiên) thì không lưu lại lần nữa
  const [saved, setSaved] = useState(() => !!quiz && quiz.picks.every((x) => x >= 0))

  async function make() {
    if (!doc) return
    setError('')
    setStatus('Đang đọc đoạn văn và soạn câu hỏi…')
    try {
      const r = await generateQuiz(doc, unit, bookTitle, setStatus)
      const q = { ...r, picks: r.questions.map(() => -1) }
      sessionQuiz.set(ck, q)
      setQuiz(q)
      setSaved(false)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setStatus('')
    }
  }

  useEffect(() => {
    if (!quiz) void make()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const answered = quiz ? quiz.picks.filter((p) => p >= 0).length : 0
  const finished = !!quiz && answered === quiz.questions.length
  const score = quiz ? quiz.questions.filter((q, i) => quiz.picks[i] === q.answer).length : 0
  const suggested = quiz && finished ? suggestLevel(quiz.questions, quiz.picks) : undefined

  // Làm xong → lưu lượt làm + đặt mức tiến độ gợi ý (người đọc vẫn sửa tay được)
  useEffect(() => {
    if (!finished || saved || !quiz || !suggested) return
    setSaved(true)
    void (async () => {
      await setLevel(bookId, unit, suggested, 'quiz')
      const rec = await db.progress.get(ck)
      if (rec)
        await db.progress.update(ck, {
          quizHistory: [...rec.quizHistory, { at: Date.now(), questions: quiz.questions, picks: quiz.picks, score, suggested, source: quiz.source }],
        })
    })()
  }, [finished, saved, quiz, suggested, bookId, unit, ck, score])

  function pick(qi: number, oi: number) {
    if (!quiz || quiz.picks[qi] >= 0) return
    const q = { ...quiz, picks: quiz.picks.map((p, i) => (i === qi ? oi : p)) }
    sessionQuiz.set(ck, q)
    setQuiz(q)
  }

  return (
    <div className="panel-body quiz-run">
      <div className="quiz-top">
        <button className="link-btn" onClick={onBack}>← Danh sách chặng</button>
        <span className="spacer" />
        {quiz && <span className="muted small">{answered}/{quiz.questions.length} câu</span>}
      </div>
      <div className="unit-title">{unit.title}</div>
      <div className="muted small">Trang {unit.from}{unit.to > unit.from ? `–${unit.to}` : ''} · câu hỏi chỉ dựa trên đoạn này</div>

      {status && (
        <div className="loading"><span className="dot" /><span className="dot" /><span className="dot" />{status} <span className="muted small">· {secs}s</span></div>
      )}
      {error && (
        <div className="error">
          {error}
          <button className="btn small" onClick={make}>Thử lại</button>
        </div>
      )}

      {quiz?.questions.map((q, qi) => {
        const p = quiz.picks[qi]
        return (
          <div key={qi} className="qz">
            <div className="qz-head">
              <span className="qz-n">Câu {qi + 1}</span>
              <span className={`qz-kind ${q.kind}`}>{KIND_LABEL[q.kind] ?? q.kind}</span>
            </div>
            <div className="qz-q">{q.question}</div>
            <div className="qz-opts">
              {q.options.map((o, oi) => {
                const cls = p < 0 ? '' : oi === q.answer ? 'right' : oi === p ? 'wrong' : 'dim'
                return (
                  <button key={oi} className={`qz-opt ${cls}`} disabled={p >= 0} onClick={() => pick(qi, oi)}>
                    <b>{'ABCD'[oi]}</b> {o}
                  </button>
                )
              })}
            </div>
            {p >= 0 && (
              <div className={`qz-exp ${p === q.answer ? 'ok' : 'bad'}`}>
                <div className="qz-verdict">{p === q.answer ? '✓ Đúng' : `✗ Chưa đúng — đáp án ${'ABCD'[q.answer]}`}</div>
                <p>{q.explanationVi}</p>
                {q.explanationEn && <p className="en">{q.explanationEn}</p>}
                {q.evidence && <blockquote>“{q.evidence}”</blockquote>}
                <button className="link-btn" onClick={() => onGoTo(q.page)}>↗ Xem trang {q.page}</button>
              </div>
            )}
          </div>
        )
      })}

      {finished && quiz && (
        <div className="quiz-result">
          <div className="qr-score">{score}/{quiz.questions.length}</div>
          <div>
            Mức gợi ý: <LevelBadge level={suggested} />
            <div className="muted small">{levelInfo(suggested)?.hint}. Bạn có thể tự chỉnh:</div>
          </div>
          <LevelSelect bookId={bookId} unit={unit} level={level} />
          <div className="unit-row">
            <button className="btn small" onClick={() => { sessionQuiz.delete(ck); setQuiz(undefined); void make() }}>↻ Bộ câu hỏi mới</button>
            <span className="spacer" />
            <button className="btn primary small" onClick={onBack}>Xong</button>
          </div>
          {quiz.source && <div className="muted small">Nguồn: {quiz.source}</div>}
        </div>
      )}
    </div>
  )
}
