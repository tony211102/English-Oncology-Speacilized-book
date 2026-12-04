import { db, getSetting, setSetting, type Explanation } from './db'
import { compatJson, hasProvider, PROVIDERS } from './openai'

const API = 'https://generativelanguage.googleapis.com/v1beta'

export class GeminiError extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const NON_TEXT = /tts|image|live|audio|embedding|robotics|computer-use/i
const version = (m: string) => parseFloat(m.match(/gemini-(\d+(\.\d+)?)/)?.[1] ?? '0')

async function credentials() {
  const key = await getSetting('geminiKey')
  const model = await getSetting('geminiModel')
  if (!key) throw new GeminiError('Chưa có Gemini API key. Vào ⚙︎ Cài đặt để dán key.')
  if (!model) throw new GeminiError('Chưa chọn model Gemini. Vào ⚙︎ Cài đặt để chọn.')
  return { key, model }
}

/** Liệt kê các model Gemini mà key này dùng được (để không phải đoán tên model). */
export async function listModels(key: string): Promise<string[]> {
  const res = await fetch(`${API}/models?pageSize=200`, { headers: { 'x-goog-api-key': key } })
  if (!res.ok) throw new GeminiError(await errorText(res))
  const data = await res.json()
  const models: string[] = (data.models ?? [])
    .filter(
      (m: { name: string; supportedGenerationMethods?: string[] }) =>
        m.name.includes('gemini') && m.supportedGenerationMethods?.includes('generateContent') && !NON_TEXT.test(m.name),
    )
    .map((m: { name: string }) => m.name.replace('models/', ''))
  await setSetting('geminiModels', JSON.stringify(models))
  return models
}

/** Model dự phòng khi model chính quá tải: các bản "flash" khác, ưu tiên bản ổn định & mới. */
async function fallbackModels(current: string, key: string): Promise<string[]> {
  let all: string[] = []
  try {
    all = JSON.parse((await getSetting('geminiModels')) || '[]')
    if (!all.length) all = await listModels(key)
  } catch {
    /* bỏ qua */
  }
  const stable = all.filter((m) => m !== current && !/preview|exp|omni|transcribe/.test(m))
  const byVer = (a: string, b: string) => version(b) - version(a)
  const flash = stable.filter((m) => /flash/.test(m) && !/lite/.test(m)).sort(byVer)
  const lite = stable.filter((m) => /flash-lite/.test(m)).sort(byVer)
  // 1 bản flash khác → 2 bản flash-lite (thường còn trống khi flash quá tải)
  return [...new Set([flash[0], lite[0], lite.find((m) => /latest/.test(m)) ?? lite[1]])].filter(
    (m): m is string => !!m,
  )
}

async function errorText(res: Response) {
  let msg = res.statusText
  try {
    msg = (await res.json())?.error?.message ?? msg
  } catch {
    /* bỏ qua */
  }
  if (res.status === 429) return 'Đã hết lượt dùng Gemini trong lúc này (gói miễn phí giới hạn số lượt/phút). Đợi khoảng 1 phút rồi bấm Thử lại.'
  if (res.status === 503 || res.status === 500)
    return 'Máy chủ Gemini đang quá tải. App đã tự thử lại và đổi model nhưng chưa được. Đợi vài giây rồi bấm Thử lại.'
  if (res.status === 400 && /API key/i.test(msg)) return 'API key không hợp lệ. Kiểm tra lại trong ⚙︎ Cài đặt.'
  if (res.status === 404) return 'Model đang chọn không còn dùng được. Vào ⚙︎ Cài đặt, bấm "Lưu & kiểm tra" để chọn lại.'
  return `Gemini báo lỗi (${res.status}): ${msg}`
}

export type StatusFn = (msg: string) => void

/**
 * Gọi Gemini và nhận JSON. Nếu model bận (503/500) thì tự thử lại,
 * sau đó chuyển sang model "flash" dự phòng. Hết lượt (429) thì chuyển model ngay.
 */
/**
 * Model vừa trả lời thành công gần đây (khi model chính quá tải).
 * Trong 10 phút sẽ thử model này TRƯỚC, khỏi phải chờ model chính báo lỗi lại.
 */
let sticky: { model: string; until: number } | null = null
/** Các model không nhận tuỳ chọn thinkingLevel → gửi không kèm. */
const noThinkingOpt = new Set<string>()

/**
 * Đọc hết nội dung phản hồi TRONG thời gian chờ: máy chủ có thể trả tiêu đề ngay
 * rồi giữ kết nối rất lâu mới gửi nội dung → timeout phải tính cả phần này.
 */
async function readFully(r: Response) {
  const body = await r.text()
  return new Response(body, { status: r.status, statusText: r.statusText, headers: r.headers })
}

async function callOnce(m: string, key: string, prompt: string, schema: object, timeoutMs: number) {
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), timeoutMs)
  const generationConfig: Record<string, unknown> = {
    temperature: 0.2,
    responseMimeType: 'application/json',
    responseSchema: schema,
  }
  // tắt bớt "suy nghĩ" của model → trả lời nhanh hơn rõ rệt (tra từ không cần suy luận dài)
  if (!noThinkingOpt.has(m)) generationConfig.thinkingConfig = { thinkingLevel: 'minimal' }
  try {
    const r = await fetch(`${API}/models/${m}:generateContent`, {
      method: 'POST',
      signal: ac.signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig }),
    })
    return await readFully(r)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Gọi Gemini và nhận JSON. Nếu model bận (503/500) thì thử lại 1 lần,
 * rồi chuyển sang model dự phòng. Hết lượt (429) thì chuyển model ngay.
 */
async function geminiJson<T>(prompt: string, schema: object, onStatus?: StatusFn, quick = false, timeScale = 1): Promise<{ data: T; model: string }> {
  const { key, model } = await credentials()
  // quick = có OpenAI dự phòng → chỉ thử Gemini 1 lần, không chờ lâu
  let models = quick ? [model] : [model, ...(await fallbackModels(model, key))]
  if (sticky && sticky.until > Date.now() && sticky.model !== model)
    models = [sticky.model, ...models.filter((m) => m !== sticky!.model)]
  let lastErr: GeminiError | null = null

  for (const [mi, m] of models.entries()) {
    for (let attempt = 0; attempt < (mi === 0 && !quick ? 2 : 1); attempt++) {
      if (mi > 0) onStatus?.(`Model trước đang quá tải, chuyển sang ${m}…`)
      else if (attempt > 0) onStatus?.('Gemini đang bận, đang thử lại…')

      let res: Response
      try {
        res = await callOnce(m, key, prompt, schema, timeScale * (quick ? 10000 : mi === 0 && attempt === 0 ? 15000 : 25000))
        // model không hỗ trợ thinkingLevel → gửi lại không kèm tuỳ chọn đó
        if (res.status === 400 && !noThinkingOpt.has(m)) {
          const msg = await res.clone().text()
          if (/thinking|invalid argument/i.test(msg)) {
            noThinkingOpt.add(m)
            res = await callOnce(m, key, prompt, schema, 25000)
          }
        }
      } catch (e) {
        if ((e as Error).name === 'AbortError') {
          lastErr = new GeminiError('Gemini phản hồi quá chậm. Bấm Thử lại.')
          continue
        }
        throw new GeminiError('Không kết nối được Gemini. Kiểm tra mạng Internet.')
      }

      if (res.ok) {
        const data = await res.json()
        const text: string | undefined = data?.candidates?.[0]?.content?.parts
          ?.filter((p: { thought?: boolean }) => !p.thought)
          .map((p: { text?: string }) => p.text ?? '')
          .join('')
        if (!text) throw new GeminiError('Gemini không trả về nội dung. Bấm Thử lại.')
        let parsed: T
        try {
          parsed = JSON.parse(text) as T
        } catch {
          throw new GeminiError('Không đọc được câu trả lời của Gemini. Bấm Thử lại.')
        }
        sticky = m === model ? null : { model: m, until: Date.now() + 10 * 60_000 }
        return { data: parsed, model: m }
      }

      lastErr = new GeminiError(await errorText(res))
      if (sticky?.model === m) sticky = null
      const transient = [500, 502, 503, 504].includes(res.status)
      if (res.status === 429 || res.status === 404) break // đổi model luôn
      if (!transient) throw lastErr
      if (mi === 0 && attempt === 0) await sleep(800)
    }
  }
  throw lastErr ?? new GeminiError('Gemini không phản hồi.')
}

export type ProviderId = 'gemini' | 'openrouter' | 'openai'
export interface ProviderSlot {
  id: ProviderId
  on: boolean
}
export const PROVIDER_LABEL: Record<ProviderId, string> = { gemini: 'Gemini', openrouter: 'OpenRouter', openai: 'OpenAI' }
const DEFAULT_SLOTS: ProviderSlot[] = [
  { id: 'gemini', on: true },
  { id: 'openrouter', on: true },
  { id: 'openai', on: true },
]

/** Thứ tự + bật/tắt các nguồn AI (lưu trong Cài đặt). */
export async function getProviderSlots(): Promise<ProviderSlot[]> {
  try {
    const saved: ProviderSlot[] = JSON.parse((await getSetting('providerSlots')) || '[]')
    const ids = new Set(saved.map((s) => s.id))
    return [...saved.filter((s) => s.id in PROVIDER_LABEL), ...DEFAULT_SLOTS.filter((d) => !ids.has(d.id))]
  } catch {
    return DEFAULT_SLOTS
  }
}

async function isReady(id: ProviderId) {
  if (id === 'gemini') return !!(await getSetting('geminiKey')) && !!(await getSetting('geminiModel'))
  return hasProvider(id)
}

/**
 * Bộ điều phối: thử lần lượt các nguồn theo thứ tự trong Cài đặt;
 * nguồn nào lỗi/quá tải/chậm thì chuyển sang nguồn kế tiếp.
 */
/** slow = việc dài (vd tạo quiz): cho mỗi nguồn nhiều thời gian hơn và chờ lâu hơn mới gọi song song. */
export async function generateJson<T>(prompt: string, schema: object, onStatus?: StatusFn, opts: { slow?: boolean } = {}): Promise<{ data: T; source: string }> {
  const timeScale = opts.slow ? 8 : 1
  const plan: ProviderId[] = []
  for (const s of await getProviderSlots()) if (s.on && (await isReady(s.id))) plan.push(s.id)
  if (!plan.length) throw new GeminiError('Chưa có nguồn AI nào được cài. Vào ⚙︎ Cài đặt để dán key (Gemini, OpenRouter hoặc OpenAI).')

  const run = async (p: ProviderId, hasBackup: boolean) => {
    if (p === 'gemini') {
      const r = await geminiJson<T>(prompt, schema, onStatus, hasBackup, timeScale)
      return { data: r.data, source: `Gemini · ${r.model}` }
    }
    const r = await compatJson<T>(p, prompt, schema, timeScale)
    return { data: r.data, source: `${PROVIDERS[p].label} · ${r.model}` }
  }

  // "Chạy song song có độ trễ" (hedge): nguồn 1 chạy trước; nếu sau HEDGE_MS
  // chưa xong (hoặc đã lỗi) thì gọi thêm nguồn kế tiếp. Lấy kết quả về trước.
  return new Promise((resolve, reject) => {
    let done = false
    let started = 0
    let failed = 0
    let lastErr: Error | null = null
    let timer: ReturnType<typeof setTimeout> | undefined

    const startNext = () => {
      if (done || started >= plan.length) return
      const i = started++
      const p = plan[i]
      if (i === 0) onStatus?.(`Đang hỏi ${PROVIDER_LABEL[p]}…`)
      else onStatus?.(`${PROVIDER_LABEL[plan[i - 1]]} chậm/lỗi, hỏi thêm ${PROVIDER_LABEL[p]}…`)
      clearTimeout(timer)
      if (started < plan.length) timer = setTimeout(startNext, HEDGE_MS * (opts.slow ? 6 : 1))
      run(p, i < plan.length - 1).then(
        (r) => {
          if (done) return
          done = true
          clearTimeout(timer)
          resolve(r)
        },
        (e) => {
          lastErr = e as Error
          failed++
          if (done) return
          if (failed >= plan.length) {
            done = true
            clearTimeout(timer)
            reject(lastErr ?? new GeminiError('Không nguồn AI nào trả lời được.'))
          } else if (failed >= started) startNext() // không còn nguồn nào đang chạy → gọi ngay nguồn kế
        },
      )
    }
    startNext()
  })
}

/** Sau bao lâu thì gọi thêm nguồn dự phòng song song. */
const HEDGE_MS = 4000

const S = (description: string) => ({ type: 'STRING', description })

export const explanationSchema = {
  type: 'OBJECT',
  properties: {
    term: S('Từ/cụm từ đúng như trong câu'),
    lemma: S('Dạng gốc (từ điển) của từ/cụm từ; với viết tắt thì ghi lại viết tắt'),
    partOfSpeech: S('Từ loại bằng tiếng Việt, vd: danh từ, tính từ, cụm danh từ, từ viết tắt'),
    ipa: S('Phiên âm IPA kiểu Anh-Mỹ có dấu gạch chéo, vd /ˈθaɪrɔɪd/. Viết tắt đọc từng chữ thì phiên âm từng chữ, vd PTC /ˌpiː tiː ˈsiː/'),
    isAbbreviation: { type: 'BOOLEAN', description: 'true nếu là từ viết tắt / ký hiệu (PTC, FNA, RAI, TSH, T4…)' },
    abbrFullEn: S('Nếu là viết tắt: dạng đầy đủ tiếng Anh đúng chuyên ngành, viết hoa chữ đầu, vd "Papillary Thyroid Carcinoma". Không phải viết tắt thì để chuỗi rỗng'),
    abbrFullVi: S('Nếu là viết tắt: thuật ngữ tiếng Việt chuẩn, vd "ung thư tuyến giáp thể nhú". Không phải thì để chuỗi rỗng'),
    meaningVi: S('Nghĩa ngắn gọn tiếng Việt (thuật ngữ y khoa chuẩn VN), tối đa 12 từ'),
    meaningEn: S('Short English definition, max 15 words'),
    contextVi: S('Giải thích chi tiết bằng tiếng Việt: trong câu này từ mang nghĩa gì, vì sao, liên hệ y khoa. 2–4 câu'),
    contextEn: S('Detailed English explanation of the meaning in this exact sentence. 2–3 sentences'),
    sentenceVi: S('Dịch cả câu sang tiếng Việt tự nhiên, đúng thuật ngữ y khoa; giữ nguyên viết tắt và ghi nghĩa trong ngoặc ở lần đầu'),
    sentenceEn: S('Paraphrase the sentence in simpler English'),
    notes: S('Tuỳ chọn: từ đồng nghĩa, lưu ý dễ nhầm. Để trống nếu không có'),
  },
  required: ['term', 'lemma', 'partOfSpeech', 'ipa', 'isAbbreviation', 'meaningVi', 'meaningEn', 'contextVi', 'contextEn', 'sentenceVi', 'sentenceEn'],
}

export interface ExplainContext {
  /** đoạn văn quanh từ được chọn */
  passage?: string
  /** chỗ trong sách định nghĩa viết tắt, vd "papillary thyroid cancer (PTC)" */
  definitionHint?: string
}

/** Giải thích một từ/cụm từ trong ngữ cảnh câu. Có bộ nhớ đệm. */
export async function explainTerm(
  term: string,
  sentence: string,
  bookTitle: string,
  ctx: ExplainContext = {},
  onStatus?: StatusFn,
): Promise<Explanation> {
  const cacheKey = `v2|${term.toLowerCase()}||${sentence}`
  const cached = await db.lookups.get(cacheKey)
  if (cached) return cached.result

  const prompt = `Bạn là trợ giảng tiếng Anh y khoa cho một bác sĩ nội trú ung thư người Việt đang đọc sách chuyên ngành "${bookTitle}".

Người đọc vừa chọn: "${term}"
Câu chứa nó: "${sentence}"
${ctx.passage ? `\nĐoạn văn xung quanh (để hiểu ngữ cảnh):\n"""${ctx.passage.slice(0, 1800)}"""\n` : ''}${
    ctx.definitionHint
      ? `\nTrong sách, viết tắt này được định nghĩa ở chỗ: "…${ctx.definitionHint}…". Ưu tiên dùng định nghĩa này.\n`
      : ''
  }
Yêu cầu:
- Giải thích đúng NGHĨA TRONG NGỮ CẢNH CÂU NÀY (không liệt kê mọi nghĩa trong từ điển).
- Dùng thuật ngữ y khoa tiếng Việt chuẩn đang dùng ở Việt Nam.
- NẾU LÀ TỪ VIẾT TẮT (vd PTC, FTC, FNA, RAI, TSH): đặt isAbbreviation=true, ghi dạng đầy đủ tiếng Anh vào abbrFullEn (vd "Papillary Thyroid Carcinoma") và tiếng Việt vào abbrFullVi (vd "ung thư tuyến giáp thể nhú"); meaningVi bắt đầu bằng thuật ngữ tiếng Việt đó. Chọn dạng đầy đủ đúng với chuyên ngành ung thư/tuyến giáp và đoạn văn.
- Nếu là cụm từ/thuật ngữ nhiều chữ, giải thích cả cụm.
- Không bịa số liệu.`

  const { data, source } = await generateJson<Explanation>(prompt, explanationSchema, onStatus)
  const result = { ...data, source }
  await db.lookups.put({ key: cacheKey, result, createdAt: Date.now() })
  return result
}

/** Hỏi tự do về đoạn đang đọc. */
export async function askAboutPassage(question: string, passage: string, bookTitle: string, onStatus?: StatusFn): Promise<string> {
  const { data: r } = await generateJson<{ answer: string }>(
    `Bạn là trợ giảng y khoa cho bác sĩ nội trú ung thư người Việt đang đọc "${bookTitle}".
Đoạn văn đang đọc:
"""${passage}"""

Câu hỏi: ${question}

Trả lời bằng tiếng Việt, rõ ràng, ngắn gọn; giữ thuật ngữ tiếng Anh quan trọng trong ngoặc. Dựa vào đoạn văn; nếu phải dùng kiến thức ngoài đoạn văn thì nói rõ.`,
    { type: 'OBJECT', properties: { answer: S('Câu trả lời') }, required: ['answer'] },
    onStatus,
  )
  return r.answer
}
