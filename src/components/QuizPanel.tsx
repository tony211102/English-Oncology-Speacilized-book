import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, setSetting, type BankQuestion, type ProgressLevel } from '../lib/db'
import type { PDFDocumentProxy } from '../lib/pdf'
import {
  bankFor, exportBank, getDaily, growUnit, importBank, LEVELS, levelInfo, pickForRound, progressKey, recordAnswers,
  setLevel, suggestLevel, TARGET_PER_UNIT, unitOf, type Unit,
} from '../lib/quiz'
import { downloadText } from '../lib/srs'

interface Props {
  bookId: number
  bookTitle: string
  doc: PDFDocumentProxy | null
  units: Unit[]
  currentPage: number
  /** mở thẳng vào quiz của chặng này */
  startKey?: string
  /** trạng thái "đang soạn dần câu hỏi" chạy nền (từ Reader) */
  bgStatus?: string
  onGoTo: (page: number) => void
  onClose: () => void
}

/** Lượt làm đang dở trong phiên này (đóng panel mở lại không mất). */
const sessionRound = new Map<string, { questions: BankQuestion[]; picks: number[] }>()

const KIND_LABEL: Record<string, string> = { recall: 'Ghi nhớ', understanding: 'Hiểu', clinical: 'Tình huống lâm sàng' }
/** Ít nhất bao nhiêu câu mới gợi ý mức tiến độ (ít quá thì chưa đáng tin). */
const MIN_FOR_LEVEL = 3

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

export function QuizPanel({ bookId, bookTitle, doc, units, currentPage, startKey, bgStatus, onGoTo, onClose }: Props) {
  const progress = useLiveQuery(() => db.progress.where('bookId').equals(bookId).toArray(), [bookId])
  const byKey = useMemo(() => new Map((progress ?? []).map((p) => [p.unitKey, p])), [progress])
  const bankCount = useLiveQuery(async () => {
    const m = new Map<string, number>()
    for (const q of await db.questions.where('bookId').equals(bookId).toArray()) m.set(q.unitKey, (m.get(q.unitKey) ?? 0) + 1)
    return m
  }, [bookId])
  const [quizKey, setQuizKey] = useState<string | undefined>(startKey)
  useEffect(() => setQuizKey(startKey), [startKey])
  const fileRef = useRef<HTMLInputElement>(null)
  const [msg, setMsg] = useState('')

  const current = unitOf(units, currentPage)
  const rated = units.filter((u) => byKey.get(u.key)?.level).length
  const totalQ = [...(bankCount?.values() ?? [])].reduce((a, b) => a + b, 0)
  const quizUnit = units.find((u) => u.key === quizKey)

  async function doExport() {
    downloadText(`Cau hoi - ${bookTitle}.json`, await exportBank(bookId, bookTitle), 'application/json')
  }
  async function doImport(f: File) {
    try {
      const r = await importBank(bookId, units, await f.text())
      setMsg(`Đã nhập ${r.added} câu${r.skipped ? `, bỏ qua ${r.skipped} câu (trùng hoặc thiếu thông tin)` : ''}.`)
    } catch (e) {
      setMsg(`Không nhập được: ${(e as Error).message}`)
    }
  }

  return (
    <aside className="side-panel quiz-panel">
      <header className="panel-head">
        <div>
          <div className="panel-title">🎯 Quiz & tiến độ</div>
          <div className="muted small">{rated}/{units.length} chặng đã đánh giá · {totalQ} câu hỏi</div>
        </div>
        <div className="lookup-actions">
          <button className="icon-btn" title="Xuất ngân hàng câu hỏi (JSON)" onClick={doExport} disabled={!totalQ}>⤓</button>
          <button className="icon-btn" title="Nhập câu hỏi từ file JSON" onClick={() => fileRef.current?.click()}>⤒</button>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void doImport(f)
            e.target.value = ''
          }} />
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
          {msg && <div className="banner-in" onClick={() => setMsg('')}>{msg}</div>}
          <DailyBox bgStatus={bgStatus} />
          <LevelBar units={units} byKey={byKey} />
          {current && (
            <div className="unit-current">
              <div className="muted small">
                Đang đọc · tr. {current.from}{current.to > current.from ? `–${current.to}` : ''} · {bankCount?.get(current.key) ?? 0} câu hỏi
              </div>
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
              const n = bankCount?.get(u.key) ?? 0
              return (
                <div key={u.key} className={`unit-item ${u.key === current?.key ? 'here' : ''}`}>
                  <button className="unit-go" onClick={() => onGoTo(u.from)} title="Đi tới đoạn này">
                    <span className="unit-pages">tr. {u.from}{u.to > u.from ? `–${u.to}` : ''}</span>
                    <span className="unit-name">{u.title}</span>
                  </button>
                  <div className="unit-row">
                    <LevelBadge level={p?.level} />
                    <span className={`qcount ${n >= TARGET_PER_UNIT ? 'full' : ''}`} title="Số câu trong ngân hàng / mục tiêu">
                      {n}/{TARGET_PER_UNIT} câu
                    </span>
                    {last && <span className="muted small">lần cuối {last.score}/{last.questions.length}</span>}
                    <span className="spacer" />
                    <button className="link-btn" onClick={() => setQuizKey(u.key)}>{n ? 'Quiz' : 'Soạn câu'}</button>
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

/** Hạn mức soạn câu hỏi mỗi ngày (để không vượt lượt miễn phí của nguồn AI). */
function DailyBox({ bgStatus }: { bgStatus?: string }) {
  const d = useLiveQuery(getDaily, [])
  if (!d) return null
  return (
    <div className="daily-box">
      <label className="daily-row">
        <input type="checkbox" checked={d.on} onChange={(e) => setSetting('quizAutoGen', e.target.checked ? 'on' : 'off')} />
        <span>Tự soạn dần câu hỏi cho các đoạn đã đọc</span>
      </label>
      <div className="daily-row muted small">
        Tối đa
        <select value={d.limit} onChange={(e) => setSetting('quizDailyLimit', e.target.value)}>
          {[2, 4, 6, 10, 16, 24].map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        câu/ngày · hôm nay đã soạn {d.used}
      </div>
      {bgStatus && <div className="daily-row small"><span className="dot" /> {bgStatus}</div>}
    </div>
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
  const bank = useLiveQuery(() => bankFor(bookId, unit.key), [bookId, unit.key])
  const [round, setRound] = useState(sessionRound.get(ck))
  const [status, setStatus] = useState('')
  const [secs, setSecs] = useState(0)
  const [error, setError] = useState('')
  // lượt đã làm xong từ trước (trong phiên) thì không lưu lại lần nữa
  const [saved, setSaved] = useState(() => !!round && round.picks.every((x) => x >= 0))

  useEffect(() => {
    if (!status) return setSecs(0)
    const t = setInterval(() => setSecs((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [status])

  function newRound(from: BankQuestion[]) {
    const qs = pickForRound(from)
    const r = { questions: qs, picks: qs.map(() => -1) }
    sessionRound.set(ck, r)
    setRound(r)
    setSaved(false)
  }

  // Mở quiz: có sẵn câu trong ngân hàng thì làm ngay, không cần gọi AI
  useEffect(() => {
    if (!round && bank?.length) newRound(bank)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bank])

  async function grow() {
    if (!doc) return
    setError('')
    setStatus('Đang soạn thêm 2 câu…')
    try {
      await growUnit(doc, bookId, bookTitle, unit, 2, setStatus)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setStatus('')
    }
  }

  const answered = round ? round.picks.filter((p) => p >= 0).length : 0
  const finished = !!round && round.questions.length > 0 && answered === round.questions.length
  const score = round ? round.questions.filter((q, i) => round.picks[i] === q.answer).length : 0
  const enough = !!round && round.questions.length >= MIN_FOR_LEVEL
  const suggested = round && finished && enough ? suggestLevel(round.questions, round.picks) : undefined
  const unseen = bank && round ? bank.filter((q) => !round.questions.some((r) => r.id === q.id)).length : 0

  // Làm xong → cập nhật thống kê từng câu, lưu lượt làm, đặt mức gợi ý (sửa tay được)
  useEffect(() => {
    if (!finished || saved || !round) return
    setSaved(true)
    void (async () => {
      await recordAnswers(round.questions, round.picks)
      if (suggested) await setLevel(bookId, unit, suggested, 'quiz')
      else if (!(await db.progress.get(ck))) await setLevel(bookId, unit, undefined, 'quiz')
      const rec = await db.progress.get(ck)
      if (rec)
        await db.progress.update(ck, {
          quizHistory: [
            ...rec.quizHistory,
            { at: Date.now(), questions: round.questions, picks: round.picks, score, suggested: suggested ?? 'unclear', source: 'ngân hàng câu hỏi' },
          ],
        })
    })()
  }, [finished, saved, round, suggested, bookId, unit, ck, score])

  function pick(qi: number, oi: number) {
    if (!round || round.picks[qi] >= 0) return
    const r = { ...round, picks: round.picks.map((p, i) => (i === qi ? oi : p)) }
    sessionRound.set(ck, r)
    setRound(r)
  }

  return (
    <div className="panel-body quiz-run">
      <div className="quiz-top">
        <button className="link-btn" onClick={onBack}>← Danh sách chặng</button>
        <span className="spacer" />
        {round && <span className="muted small">{answered}/{round.questions.length} câu</span>}
      </div>
      <div className="unit-title">{unit.title}</div>
      <div className="muted small">
        Trang {unit.from}{unit.to > unit.from ? `–${unit.to}` : ''} · ngân hàng có {bank?.length ?? 0} câu cho đoạn này
      </div>

      {bank && !bank.length && !status && (
        <div className="empty">
          <p><strong>Đoạn này chưa có câu hỏi.</strong></p>
          <p className="muted small">
            Mỗi lần soạn 2 câu (yêu cầu nhỏ nên nguồn AI miễn phí vẫn kịp). App cũng tự soạn dần mỗi ngày cho các đoạn đã đọc,
            hoặc bạn nhập câu hỏi từ file JSON (nút ⤒ ở trên).
          </p>
          <button className="btn primary small" onClick={grow} disabled={!doc}>＋ Soạn 2 câu bằng AI</button>
        </div>
      )}

      {status && (
        <div className="loading"><span className="dot" /><span className="dot" /><span className="dot" />{status} <span className="muted small">· {secs}s</span></div>
      )}
      {error && (
        <div className="error">
          {error}
          <button className="btn small" onClick={grow}>Thử lại</button>
        </div>
      )}

      {round?.questions.map((q, qi) => {
        const p = round.picks[qi]
        return (
          <div key={q.id ?? qi} className="qz">
            <div className="qz-head">
              <span className="qz-n">Câu {qi + 1}</span>
              <span className={`qz-kind ${q.kind}`}>{KIND_LABEL[q.kind] ?? q.kind}</span>
              <span className="spacer" />
              {q.seen > 0 && <span className="muted small">đã làm {q.seen} lần, đúng {q.correct}</span>}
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
                {q.explanationVi && <p>{q.explanationVi}</p>}
                {q.explanationEn && <p className="en">{q.explanationEn}</p>}
                {q.evidence && <blockquote>“{q.evidence}”</blockquote>}
                <div className="unit-row">
                  <button className="link-btn" onClick={() => onGoTo(q.page)}>↗ Xem trang {q.page}</button>
                  <span className="spacer" />
                  <span className="muted small">{q.source}</span>
                </div>
              </div>
            )}
          </div>
        )
      })}

      {finished && round && (
        <div className="quiz-result">
          <div className="qr-score">{score}/{round.questions.length}</div>
          {suggested ? (
            <div>
              Mức gợi ý: <LevelBadge level={suggested} />
              <div className="muted small">{levelInfo(suggested)?.hint}. Bạn có thể tự chỉnh:</div>
            </div>
          ) : (
            <div className="muted small">
              Cần ít nhất {MIN_FOR_LEVEL} câu mới gợi ý mức tiến độ. Câu hỏi sẽ được soạn thêm dần; bạn vẫn có thể tự chọn mức:
            </div>
          )}
          <LevelSelect bookId={bookId} unit={unit} level={level} />
          <div className="unit-row">
            {bank && bank.length > 0 && (
              <button className="btn small" onClick={() => newRound(bank)} title={unseen ? `Còn ${unseen} câu chưa có trong lượt này` : 'Trộn lại, ưu tiên câu hay sai'}>
                ↻ Lượt mới
              </button>
            )}
            {bank && bank.length < 12 && (
              <button className="btn small" onClick={grow} disabled={!!status || !doc}>＋ Soạn thêm 2 câu</button>
            )}
            <span className="spacer" />
            <button className="btn primary small" onClick={onBack}>Xong</button>
          </div>
        </div>
      )}

      {round && !finished && bank && bank.length < TARGET_PER_UNIT && !status && (
        <p className="muted small" style={{ marginTop: '1rem' }}>
          Đoạn này mới có {bank.length}/{TARGET_PER_UNIT} câu.{' '}
          <button className="link-btn" onClick={grow} disabled={!doc}>＋ Soạn thêm 2 câu</button>
        </p>
      )}
    </div>
  )
}
