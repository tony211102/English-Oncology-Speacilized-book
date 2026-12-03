import { getSetting, setSetting } from './db'

const API = 'https://api.openai.com/v1'

export class OpenAIError extends Error {}

/** Model không dùng để chat văn bản */
const NON_CHAT = /audio|realtime|tts|transcribe|whisper|image|dall-e|embedding|moderation|search|instruct|codex|computer|babbage|davinci|sora/i

/** Liệt kê các model chat mà key này dùng được (mới nhất trước). */
export async function listOpenAIModels(key: string): Promise<string[]> {
  const res = await fetch(`${API}/models`, { headers: { Authorization: `Bearer ${key}` } })
  if (!res.ok) throw new OpenAIError(await errorText(res))
  const data = await res.json()
  const models: string[] = (data.data ?? [])
    .filter((m: { id: string }) => /^(gpt|o\d)/.test(m.id) && !NON_CHAT.test(m.id))
    .sort((a: { created: number }, b: { created: number }) => b.created - a.created)
    .map((m: { id: string }) => m.id)
  await setSetting('openaiModels', JSON.stringify(models))
  return models
}

/** Mặc định: bản "mini" mới nhất (nhanh, rẻ, đủ tốt cho tra từ), bỏ bản có ngày cụ thể. */
export function pickDefaultOpenAI(models: string[]) {
  const plain = models.filter((m) => !/\d{4}-\d{2}-\d{2}|preview|chat-latest/.test(m))
  return (
    plain.find((m) => /^gpt.*-mini$/.test(m)) ??
    plain.find((m) => /mini/.test(m) && !/nano/.test(m)) ??
    plain[0] ??
    models[0] ??
    ''
  )
}

async function errorText(res: Response) {
  let msg = res.statusText
  try {
    msg = (await res.json())?.error?.message ?? msg
  } catch {
    /* bỏ qua */
  }
  if (res.status === 401) return 'OpenAI API key không hợp lệ. Kiểm tra lại trong ⚙︎ Cài đặt.'
  if (res.status === 429)
    return /quota|billing/i.test(msg)
      ? 'Tài khoản OpenAI API hết tiền/hạn mức. Nạp thêm tại platform.openai.com → Billing.'
      : 'OpenAI đang giới hạn số lượt. Đợi một chút rồi thử lại.'
  if (res.status >= 500) return 'Máy chủ OpenAI đang lỗi/quá tải. Thử lại sau vài giây.'
  return `OpenAI báo lỗi (${res.status}): ${msg}`
}

/** Đổi schema kiểu Gemini (STRING/OBJECT…) sang JSON Schema "strict" của OpenAI. */
function toJsonSchema(s: Record<string, unknown>): Record<string, unknown> {
  const type = String(s.type).toLowerCase()
  if (type === 'object') {
    const props = s.properties as Record<string, Record<string, unknown>>
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(props)) out[k] = toJsonSchema(v)
    return { type: 'object', properties: out, required: Object.keys(props), additionalProperties: false }
  }
  if (type === 'array') return { type: 'array', items: toJsonSchema(s.items as Record<string, unknown>) }
  return { type, ...(s.description ? { description: s.description } : {}) }
}

/** Model không nhận tuỳ chọn reasoning_effort → gửi không kèm */
const noReasoningOpt = new Set<string>()

export async function hasOpenAI() {
  return !!(await getSetting('openaiKey')) && !!(await getSetting('openaiModel'))
}

export async function openaiJson<T>(prompt: string, schema: object): Promise<{ data: T; model: string }> {
  const key = await getSetting('openaiKey')
  const model = await getSetting('openaiModel')
  if (!key || !model) throw new OpenAIError('Chưa cài OpenAI API key trong ⚙︎ Cài đặt.')

  const send = async (withReasoning: boolean) => {
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), 30000)
    try {
      return await fetch(`${API}/chat/completions`, {
        method: 'POST',
        signal: ac.signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: prompt }],
          response_format: {
            type: 'json_schema',
            json_schema: { name: 'answer', strict: true, schema: toJsonSchema(schema as Record<string, unknown>) },
          },
          // tra từ không cần suy luận dài → nhanh hơn
          ...(withReasoning ? { reasoning_effort: 'minimal' } : {}),
        }),
      })
    } finally {
      clearTimeout(timer)
    }
  }

  let res: Response
  try {
    res = await send(!noReasoningOpt.has(model))
    if (res.status === 400 && !noReasoningOpt.has(model)) {
      const msg = await res.clone().text()
      if (/reasoning/i.test(msg)) {
        noReasoningOpt.add(model)
        res = await send(false)
      }
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new OpenAIError('OpenAI phản hồi quá chậm. Bấm Thử lại.')
    throw new OpenAIError('Không kết nối được OpenAI. Kiểm tra mạng Internet.')
  }
  if (!res.ok) throw new OpenAIError(await errorText(res))
  const j = await res.json()
  const msg = j?.choices?.[0]?.message
  if (msg?.refusal) throw new OpenAIError('OpenAI từ chối trả lời câu này.')
  try {
    return { data: JSON.parse(msg?.content ?? '') as T, model }
  } catch {
    throw new OpenAIError('Không đọc được câu trả lời của OpenAI. Bấm Thử lại.')
  }
}
