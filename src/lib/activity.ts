import { db, type Activity } from './db'

/** Ngày theo giờ máy, dạng YYYY-MM-DD. */
export const dayOf = (t: number | Date = Date.now()) => new Date(t).toLocaleDateString('sv')

/** Ghi lại một hoạt động trong ngày hôm nay (đọc trang, ôn thẻ, trả lời quiz). */
export async function logActivity(kind: 'pages' | 'reviews' | 'quiz', n = 1) {
  const day = dayOf()
  try {
    await db.transaction('rw', db.activity, async () => {
      const a: Activity = (await db.activity.get(day)) ?? { day, pages: 0, reviews: 0, quiz: 0 }
      a[kind] += n
      await db.activity.put(a)
    })
  } catch {
    /* ghi nhật ký hỏng thì bỏ qua, không làm phiền người đọc */
  }
}

/**
 * Tập các ngày có học. Ngoài bảng `activity` (ghi từ phiên 4), lấy thêm dấu vết cũ:
 * ngày tạo flashcard / ghi chú, ngày ôn thẻ gần nhất, ngày làm quiz.
 */
export async function activeDays(): Promise<Map<string, number>> {
  const m = new Map<string, number>()
  const add = (day: string, n = 1) => m.set(day, (m.get(day) ?? 0) + n)
  for (const a of await db.activity.toArray()) add(a.day, a.pages + a.reviews + a.quiz)
  for (const c of await db.cards.toArray()) {
    add(dayOf(c.createdAt))
    if (c.fsrs.last_review) add(dayOf(new Date(c.fsrs.last_review)))
  }
  for (const n of await db.annotations.toArray()) add(dayOf(n.createdAt))
  for (const p of await db.progress.toArray()) for (const q of p.quizHistory) add(dayOf(q.at), q.questions.length)
  return m
}

const prevDay = (day: string) => {
  const d = new Date(day + 'T12:00:00')
  d.setDate(d.getDate() - 1)
  return dayOf(d)
}

/** Chuỗi ngày học liên tiếp. Hôm nay chưa học thì vẫn tính chuỗi đến hôm qua. */
export function streakOf(days: Map<string, number>, today = dayOf()) {
  let d = days.has(today) ? today : prevDay(today)
  let current = 0
  while (days.has(d)) {
    current++
    d = prevDay(d)
  }
  // chuỗi dài nhất
  let best = 0
  for (const day of days.keys()) {
    if (days.has(prevDay(day))) continue // không phải ngày đầu chuỗi
    let len = 0
    let x = day
    while (days.has(x)) {
      len++
      const nx = new Date(x + 'T12:00:00')
      nx.setDate(nx.getDate() + 1)
      x = dayOf(nx)
    }
    best = Math.max(best, len)
  }
  return { current, best, todayDone: days.has(today) }
}
