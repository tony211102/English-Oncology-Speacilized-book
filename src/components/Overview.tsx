import { useLiveQuery } from 'dexie-react-hooks'
import { db, type Book, type Progress } from '../lib/db'
import { activeDays, dayOf, streakOf } from '../lib/activity'
import { countDueToday } from '../lib/srs'
import { LEVELS, levelInfo } from '../lib/quiz'

const WEEKS = 12
const WEEKDAY = ['T2', '', 'T4', '', 'T6', '', 'CN']

/** Lưới 12 tuần gần nhất, mỗi ô là một ngày, đậm hơn = học nhiều hơn. */
function Heatmap({ days }: { days: Map<string, number> }) {
  const today = new Date()
  today.setHours(12, 0, 0, 0)
  // bắt đầu từ thứ Hai của tuần cách đây WEEKS-1 tuần
  const start = new Date(today)
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7) - (WEEKS - 1) * 7)
  const cols: { day: string; n: number; future: boolean }[][] = []
  for (let w = 0; w < WEEKS; w++) {
    const col = []
    for (let d = 0; d < 7; d++) {
      const x = new Date(start)
      x.setDate(start.getDate() + w * 7 + d)
      const day = dayOf(x)
      col.push({ day, n: days.get(day) ?? 0, future: x > today })
    }
    cols.push(col)
  }
  const shade = (n: number) => (n === 0 ? 0 : n < 5 ? 1 : n < 15 ? 2 : n < 40 ? 3 : 4)
  return (
    <div className="heat">
      <div className="heat-days">{WEEKDAY.map((w, i) => <span key={i}>{w}</span>)}</div>
      {cols.map((col, i) => (
        <div key={i} className="heat-col">
          {col.map((c) => (
            <span
              key={c.day}
              className={`heat-cell s${c.future ? 'x' : shade(c.n)}`}
              title={c.future ? '' : `${c.day.split('-').reverse().join('/')}: ${c.n ? `${c.n} hoạt động` : 'chưa học'}`}
            />
          ))}
        </div>
      ))}
    </div>
  )
}

function BookProgress({ book, progress, due, bank }: { book: Book; progress: Progress[]; due: number; bank: number }) {
  const units = book.units ?? []
  const byKey = new Map(progress.map((p) => [p.unitKey, p]))
  const count = (id?: string) => units.filter((u) => byKey.get(u.key)?.level === id).length
  const graded = units.filter((u) => byKey.get(u.key)?.level).length
  const pct = Math.round(((book.lastPage || 1) / book.numPages) * 100)
  const open = (page?: number) => (location.hash = page ? `#/read/${book.id}/${page}` : `#/read/${book.id}`)

  return (
    <section className="ov-book">
      <div className="ov-book-head">
        <a className="ov-book-title" onClick={() => open()}>{book.title}</a>
        <span className="spacer" />
        <span className="muted small">
          Trang {book.lastPage || 1}/{book.numPages} ({pct}%) · {due} thẻ cần ôn · {bank} câu hỏi
        </span>
      </div>

      {units.length === 0 ? (
        <p className="muted small">Mở sách một lần để app chia sách thành các chặng đọc.</p>
      ) : (
        <>
          <div className="ov-stack" title={`${graded}/${units.length} chặng đã có mức`}>
            {[...LEVELS].reverse().map((l) => {
              const n = count(l.id)
              return n ? <div key={l.id} style={{ flex: n, background: l.color }} /> : null
            })}
            {units.length - graded > 0 && <div style={{ flex: units.length - graded }} className="ov-none" />}
          </div>
          <div className="ov-legend small">
            {[...LEVELS].reverse().map((l) => (
              <span key={l.id}>
                <i style={{ background: l.color }} /> {l.label}: <b>{count(l.id)}</b>
              </span>
            ))}
            <span>
              <i className="ov-none" /> Chưa đánh giá: <b>{units.length - graded}</b>
            </span>
          </div>

          <details>
            <summary className="small">Xem {units.length} chặng</summary>
            <div className="ov-units">
              {units.map((u) => {
                const p = byKey.get(u.key)
                const lv = levelInfo(p?.level)
                const last = p?.quizHistory.at(-1)
                const read = (book.lastPage || 1) >= u.from
                return (
                  <button
                    key={u.key}
                    className={`ov-unit ${read ? '' : 'unread'}`}
                    style={lv ? { borderLeftColor: lv.color } : undefined}
                    onClick={() => open(u.from)}
                    title="Mở sách tại chặng này"
                  >
                    <span className="ov-unit-page">tr. {u.from === u.to ? u.from : `${u.from}–${u.to}`}</span>
                    <span className="ov-unit-title">{u.title}</span>
                    <span className="ov-unit-level" style={lv ? { color: lv.color } : undefined}>
                      {lv ? lv.label : read ? 'chưa làm quiz' : 'chưa đọc'}
                      {last ? ` · ${last.score}/${last.questions.length}` : ''}
                    </span>
                  </button>
                )
              })}
            </div>
          </details>
        </>
      )}
    </section>
  )
}

/** Trang Tổng quan: chuỗi ngày học, thẻ cần ôn, tiến độ từng sách theo chặng. */
export function Overview() {
  const data = useLiveQuery(async () => {
    const [books, cards, progress, questions, days, todayAct] = await Promise.all([
      db.books.orderBy('lastOpenedAt').reverse().toArray(),
      db.cards.toArray(),
      db.progress.toArray(),
      db.questions.toArray(),
      activeDays(),
      db.activity.get(dayOf()),
    ])
    return { books, cards, progress, questions, days, todayAct }
  }, [])
  if (!data) return null
  const { books, cards, progress, questions, days, todayAct } = data
  const streak = streakOf(days)
  const due = countDueToday(cards)

  return (
    <div className="overview">
      <h2>Tổng quan</h2>

      <div className="ov-stats">
        <div className="ov-stat">
          <div className="rb-num">🔥 {streak.current}</div>
          <div className="muted small">
            ngày học liên tiếp{streak.best > streak.current ? ` · dài nhất ${streak.best}` : ''}
            {!streak.todayDone && streak.current > 0 && <><br />Học hôm nay để giữ chuỗi!</>}
          </div>
        </div>
        <div className="ov-stat">
          <div className="rb-num">{due}</div>
          <div className="muted small">thẻ cần ôn hôm nay</div>
          <button className="btn primary small" disabled={!due} onClick={() => (location.hash = '#/review')}>Ôn ngay →</button>
        </div>
        <div className="ov-stat">
          <div className="ov-today">
            <span><b>{todayAct?.pages ?? 0}</b> trang</span>
            <span><b>{todayAct?.reviews ?? 0}</b> lượt ôn thẻ</span>
            <span><b>{todayAct?.quiz ?? 0}</b> câu quiz</span>
          </div>
          <div className="muted small">hôm nay</div>
        </div>
      </div>

      <section className="ov-book">
        <div className="ov-book-head">
          <strong>12 tuần gần đây</strong>
          <span className="spacer" />
          <span className="muted small">{days.size} ngày có học</span>
        </div>
        <Heatmap days={days} />
      </section>

      <h3>Tiến độ từng sách</h3>
      {books.length === 0 && <p className="muted">Chưa có sách nào. Vào <a href="#/">Thư viện</a> để thêm PDF.</p>}
      {books.map((b) => (
        <BookProgress
          key={b.id}
          book={b}
          progress={progress.filter((p) => p.bookId === b.id)}
          due={countDueToday(cards.filter((c) => c.bookId === b.id))}
          bank={questions.filter((q) => q.bookId === b.id).length}
        />
      ))}
    </div>
  )
}
