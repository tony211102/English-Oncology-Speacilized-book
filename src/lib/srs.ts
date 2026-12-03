import { fsrs, generatorParameters, Rating, State, type Grade } from 'ts-fsrs'
import { db, type Flashcard } from './db'
import { logActivity } from './activity'

/** Bộ lập lịch FSRS (mức nhớ mong muốn 90%, có "fuzz" để thẻ không dồn cùng ngày). */
export const scheduler = fsrs(generatorParameters({ request_retention: 0.9, enable_fuzz: true }))

export const GRADES: { grade: Grade; label: string; vi: string; key: string; cls: string }[] = [
  { grade: Rating.Again, label: 'Again', vi: 'Quên', key: '1', cls: 'again' },
  { grade: Rating.Hard, label: 'Hard', vi: 'Khó', key: '2', cls: 'hard' },
  { grade: Rating.Good, label: 'Good', vi: 'Nhớ', key: '3', cls: 'good' },
  { grade: Rating.Easy, label: 'Easy', vi: 'Dễ', key: '4', cls: 'easy' },
]

const dueTime = (c: Flashcard) => new Date(c.fsrs.due).getTime()

/** Thẻ đến hạn ôn (due ≤ bây giờ), thẻ cũ quá hạn lâu nhất lên trước, thẻ mới sau cùng. */
export async function dueCards(now = new Date()): Promise<Flashcard[]> {
  const t = now.getTime()
  const all = await db.cards.toArray()
  return all
    .filter((c) => dueTime(c) <= t)
    .sort((a, b) => {
      const an = a.fsrs.state === State.New ? 1 : 0
      const bn = b.fsrs.state === State.New ? 1 : 0
      return an - bn || dueTime(a) - dueTime(b)
    })
}

/** Đếm thẻ cần ôn tính đến cuối ngày hôm nay. */
export function countDueToday(cards: Flashcard[], now = new Date()) {
  const end = new Date(now)
  end.setHours(23, 59, 59, 999)
  return cards.filter((c) => dueTime(c) <= end.getTime()).length
}

/** Khoảng thời gian tới lần ôn sau cho từng nút, vd "10 phút", "3 ngày". */
export function previewIntervals(card: Flashcard, now = new Date()): Record<number, string> {
  const r = scheduler.repeat(card.fsrs, now)
  const out: Record<number, string> = {}
  for (const g of GRADES) out[g.grade] = humanize(new Date(r[g.grade].card.due).getTime() - now.getTime())
  return out
}

export async function gradeCard(card: Flashcard, grade: Grade, now = new Date()) {
  const { card: next } = scheduler.next(card.fsrs, now, grade)
  await db.cards.update(card.id!, { fsrs: next })
  void logActivity('reviews')
  return next
}

function humanize(ms: number) {
  const min = Math.max(1, Math.round(ms / 60000))
  if (min < 60) return `${min} phút`
  const h = Math.round(min / 60)
  if (h < 24) return `${h} giờ`
  const d = Math.round(h / 24)
  if (d < 31) return `${d} ngày`
  const mo = Math.round(d / 30)
  if (mo < 12) return `${mo} tháng`
  return `${(d / 365).toFixed(1)} năm`
}

/* ---------- Xuất Anki (TSV) ---------- */

const esc = (s: string | undefined) => (s ?? '').replace(/\t/g, ' ').replace(/\r?\n/g, '<br>')
const htmlEsc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function boldTerm(sentence: string, term: string) {
  const safe = htmlEsc(sentence)
  const re = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')
  return safe.replace(re, (m) => `<b>${m}</b>`)
}

/**
 * Tạo file TSV để nhập vào Anki (File → Import). 2 cột: Mặt trước | Mặt sau, có HTML.
 * Dòng `#separator`/`#html` là chỉ dẫn Anki hiểu được (Anki ≥ 2.1.54).
 */
export function cardsToAnkiTsv(cards: Flashcard[], bookTitle: (id: number) => string) {
  const lines = ['#separator:tab', '#html:true', '#tags column:3']
  for (const c of cards) {
    const e = c.explanation
    const front = `<div style="font-size:1.4em"><b>${htmlEsc(c.term)}</b></div><div><i>${boldTerm(c.sentence, c.term)}</i></div>`
    const parts = [
      e.ipa && `<div>${htmlEsc(e.ipa)}${e.partOfSpeech ? ` · ${htmlEsc(e.partOfSpeech)}` : ''}</div>`,
      e.isAbbreviation && e.abbrFullEn && `<div><b>${htmlEsc(e.abbrFullEn)}</b>${e.abbrFullVi ? ` = ${htmlEsc(e.abbrFullVi)}` : ''}</div>`,
      `<div><b>${htmlEsc(e.meaningVi)}</b> · ${htmlEsc(e.meaningEn)}</div>`,
      e.contextVi && `<div style="margin-top:.5em">${htmlEsc(e.contextVi)}</div>`,
      e.sentenceVi && `<div style="margin-top:.5em;color:#666"><i>${htmlEsc(e.sentenceVi)}</i></div>`,
      `<div style="margin-top:.5em;color:#999;font-size:.8em">${htmlEsc(bookTitle(c.bookId))} · trang ${c.page}</div>`,
    ].filter(Boolean)
    const tag = 'MedReader'
    lines.push([esc(front), esc(parts.join('')), tag].join('\t'))
  }
  return lines.join('\n') + '\n'
}

export function downloadText(name: string, text: string, type = 'text/tab-separated-values') {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
