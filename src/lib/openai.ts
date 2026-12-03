import { getSetting, setSetting } from './db'

/**
 * Kết nối các dịch vụ dùng chuẩn "OpenAI-compatible": OpenAI và OpenRouter.
 */
export type CompatId = 'openai' | 'openrouter'

interface ProviderCfg {
  id: CompatId
  label: string
  base: string
  keyName: string
  modelName: string
  extraHeaders?: Record<string, string>
}

export const PROVIDERS: Record<CompatId, ProviderCfg> = {
  openai: { id: 'openai', label: 'OpenAI', base: 'https://api.openai.com/v1', keyName: 'openaiKey', modelName: 'openaiModel' },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    base: 'https://openrouter.ai/api/v1',
    keyName: 'openrouterKey',
    modelName: 'openrouterModel',
    extraHeaders: { 'X-Title': 'MedReader' },
  },
}

export class CompatError extends Error {}
/** giữ tên cũ cho các chỗ đang dùng */
export const OpenAIError = CompatError

/** Thông tin model OpenRouter (giá, khả năng trả JSON có cấu trúc) */
export interface RouterModel {
  id: string
  free: boolean
  structured: boolean
}

const NON_CHAT = /audio|realtime|tts|transcribe|whisper|image|dall-e|embedding|moderation|search|instruct|codex|computer|babbage|davinci|sora/i

async function errorText(p: ProviderCfg, res: Response) {
  let msg = res.statusText
  try {
    msg = (await res.json())?.error?.message ?? msg
  } catch {
    /* bỏ qua */
  }
  if (res.status === 401) return `${p.label} API key không hợp lệ. Kiểm tra lại trong ⚙︎ Cài đặt.`
  if (res.status === 402) return `${p.label}: tài khoản hết tiền/credit cho model này. Chọn model miễn phí (:free) hoặc nạp thêm.`
  if (res.status === 429)
    return /quota|billing|credit/i.test(msg)
      ? `${p.label}: hết tiền/hạn mức. Kiểm tra mục Billing/Credits.`
      : `${p.label} đang giới hạn số lượt (model miễn phí hay bị). Đợi một chút rồi thử lại.`
  if (res.status >= 500) return `Máy chủ ${p.label} đang lỗi/quá tải. Thử lại sau vài giây.`
  return `${p.label} báo lỗi (${res.status}): ${msg}`
}

// ---------------- danh sách model ----------------

export async function listOpenAIModels(key: string): Promise<string[]> {
  const p = PROVIDERS.openai
  const res = await fetch(`${p.base}/models`, { headers: { Authorization: `Bearer ${key}` } })
  if (!res.ok) throw new CompatError(await errorText(p, res))
  const data = await res.json()
  const models: string[] = (data.data ?? [])
    .filter((m: { id: string }) => /^(gpt|o\d)/.test(m.id) && !NON_CHAT.test(m.id))
    .sort((a: { created: number }, b: { created: number }) => b.created - a.created)
    .map((m: { id: string }) => m.id)
  return models
}

export function pickDefaultOpenAI(models: string[]) {
  const plain = models.filter((m) => !/\d{4}-\d{2}-\d{2}|preview|chat-latest/.test(m))
  return plain.find((m) => /^gpt.*-mini$/.test(m)) ?? plain.find((m) => /mini/.test(m) && !/nano/.test(m)) ?? plain[0] ?? models[0] ?? ''
}

/** Kiểm tra key OpenRouter (danh sách model là công khai nên phải kiểm tra key riêng). */
async function checkRouterKey(key: string) {
  const p = PROVIDERS.openrouter
  const res = await fetch(`${p.base}/key`, { headers: { Authorization: `Bearer ${key}` } })
  if (!res.ok) throw new CompatError(await errorText(p, res))
}

export async function listRouterModels(key: string): Promise<RouterModel[]> {
  await checkRouterKey(key)
  const res = await fetch(`${PROVIDERS.openrouter.base}/models`)
  if (!res.ok) throw new CompatError(await errorText(PROVIDERS.openrouter, res))
  const data = await res.json()
  type Raw = {
    id: string
    created?: number
    pricing?: { prompt?: string; completion?: string }
    supported_parameters?: string[]
    architecture?: { output_modalities?: string[] }
  }
  const list: RouterModel[] = (data.data ?? [])
    .filter((m: Raw) => !m.architecture?.output_modalities || m.architecture.output_modalities.includes('text'))
    .filter((m: Raw) => !/image|audio|embed|tts|vision-only/i.test(m.id))
    .sort((a: Raw, b: Raw) => (b.created ?? 0) - (a.created ?? 0))
    .map((m: Raw) => ({
      id: m.id,
      free: m.id.endsWith(':free') || (Number(m.pricing?.prompt) === 0 && Number(m.pricing?.completion) === 0),
      structured: !!m.supported_parameters?.some((s) => s === 'structured_outputs' || s === 'response_format'),
    }))
  await setSetting('openrouterModels', JSON.stringify(list))
  return list
}

/** Mặc định: model MIỄN PHÍ, hỗ trợ trả JSON, ưu tiên các dòng model lớn quen thuộc. */
function rankRouter(models: RouterModel[]) {
  const order = [/google\/gemini/, /openai\/gpt/, /google\/gemma-4-31b/, /google\/gemma-4/, /deepseek/, /qwen/, /meta-llama\/llama/, /nvidia\/nemotron-3-ultra/, /google\/gemma/, /mistral/, /nvidia/]
  const rank = (m: RouterModel) => {
    const i = order.findIndex((r) => r.test(m.id))
    return (i < 0 ? order.length : i) + (m.structured ? 0 : 0.5)
  }
  return [...models].sort((a, b) => rank(a) - rank(b))
}

export function pickDefaultRouter(models: RouterModel[]) {
  const free = models.filter((m) => m.free && m.structured && m.id !== 'openrouter/auto')
  return rankRouter(free)[0]?.id ?? models.find((m) => m.free)?.id ?? ''
}

// ---------------- gọi model ----------------

/** Đổi schema kiểu Gemini (STRING/OBJECT…) sang JSON Schema "strict". */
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

/** Lấy khối JSON đầu tiên trong câu trả lời (khi model không hỗ trợ JSON có cấu trúc). */
function extractJson(text: string) {
  const cleaned = text.replace(/```(?:json)?/g, '')
  const a = cleaned.indexOf('{')
  const b = cleaned.lastIndexOf('}')
  return JSON.parse(a >= 0 && b > a ? cleaned.slice(a, b + 1) : cleaned)
}

const noReasoningOpt = new Set<string>()
const noSchemaOpt = new Set<string>()

export async function hasProvider(id: CompatId) {
  const p = PROVIDERS[id]
  return !!(await getSetting(p.keyName)) && !!(await getSetting(p.modelName))
}

/** Lỗi tạm thời (nghẽn, quá tải, quá chậm) → nên thử model khác */
class TransientError extends CompatError {}

/**
 * Gọi 1 nguồn OpenAI-compatible. Với OpenRouter: nếu model đang chọn bị nghẽn
 * thì tự thử thêm tối đa 2 model miễn phí khác trước khi báo lỗi.
 */
export async function compatJson<T>(id: CompatId, prompt: string, schema: object, timeScale = 1): Promise<{ data: T; model: string }> {
  const p = PROVIDERS[id]
  const key = await getSetting(p.keyName)
  const model = await getSetting(p.modelName)
  if (!key || !model) throw new CompatError(`Chưa cài ${p.label} API key trong ⚙︎ Cài đặt.`)
  let candidates = [model]
  if (id === 'openrouter') {
    try {
      const list: RouterModel[] = JSON.parse((await getSetting('openrouterModels')) || '[]')
      const alts = rankRouter(
        list.filter((m) => m.free && m.id !== model && !/^openrouter\/|1\.7b|nano|toolcall|flint|lyria/i.test(m.id)),
      )
      // Không dùng "openrouter/free": thử 12/2026 nó chuyển sang model flint (suy nghĩ ~36 s, JSON hỏng, sai chính tả thuật ngữ).
      candidates = [model, ...alts.slice(0, 2).map((m) => m.id)]
    } catch {
      /* bỏ qua */
    }
  }
  let lastErr: Error | null = null
  for (const m of candidates) {
    try {
      return await compatOnce<T>(id, key, m, prompt, schema, 12000 * timeScale)
    } catch (e) {
      lastErr = e as Error
      if (!(e instanceof TransientError)) throw e
    }
  }
  throw lastErr ?? new CompatError(`${p.label} không trả lời được.`)
}

async function compatOnce<T>(id: CompatId, key: string, model: string, prompt: string, schema: object, timeoutMs: number): Promise<{ data: T; model: string }> {
  const p = PROVIDERS[id]

  let structured = !noSchemaOpt.has(model)
  if (id === 'openrouter' && structured) {
    try {
      const list: RouterModel[] = JSON.parse((await getSetting('openrouterModels')) || '[]')
      const info = list.find((m) => m.id === model)
      if (info && !info.structured) structured = false
    } catch {
      /* bỏ qua */
    }
  }
  const jsonSchema = toJsonSchema(schema as Record<string, unknown>)

  const send = async (useSchema: boolean, useReasoning: boolean) => {
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), timeoutMs)
    const content = useSchema
      ? prompt
      : `${prompt}\n\nCHỈ trả về một đối tượng JSON hợp lệ (không giải thích thêm) theo JSON Schema sau:\n${JSON.stringify(jsonSchema)}`
    try {
      const r = await fetch(`${p.base}/chat/completions`, {
        method: 'POST',
        signal: ac.signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}`, ...(p.extraHeaders ?? {}) },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content }],
          ...(useSchema
            ? { response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema: jsonSchema } } }
            : {}),
          ...(useReasoning && id === 'openai' ? { reasoning_effort: 'minimal' } : {}),
          ...(id === 'openrouter' ? { reasoning: { effort: 'low', exclude: true } } : {}),
        }),
      })
      const body = await r.text() // đọc hết nội dung trong thời gian chờ
      return new Response(body, { status: r.status, statusText: r.statusText, headers: r.headers })
    } finally {
      clearTimeout(timer)
    }
  }

  let res: Response
  try {
    res = await send(structured, !noReasoningOpt.has(model))
    if (res.status === 400) {
      const msg = await res.clone().text()
      if (/reasoning/i.test(msg) && !noReasoningOpt.has(model)) {
        noReasoningOpt.add(model)
        res = await send(structured, false)
      } else if (structured && /response_format|json_schema|structured/i.test(msg)) {
        noSchemaOpt.add(model)
        structured = false
        res = await send(false, false)
      }
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new TransientError(`${p.label} phản hồi quá chậm. Bấm Thử lại.`)
    if (!navigator.onLine) throw new CompatError(`Không kết nối được ${p.label}. Kiểm tra mạng Internet.`)
    // kết nối bị ngắt giữa chừng (thường do model miễn phí quá tải) → thử model khác
    console.warn(`[${p.label}] ${model}:`, e)
    throw new TransientError(`${p.label} bị ngắt kết nối giữa chừng. Bấm Thử lại.`)
  }
  if (!res.ok) {
    const text = await errorText(p, res)
    if (res.status === 429 || res.status >= 500 || (res.status === 402 && id === 'openrouter')) throw new TransientError(text)
    throw new CompatError(text)
  }
  const j = await res.json()
  if (j?.error) throw new CompatError(`${p.label} báo lỗi: ${j.error.message ?? 'không rõ'}`)
  const msg = j?.choices?.[0]?.message
  if (msg?.refusal) throw new CompatError(`${p.label} từ chối trả lời câu này.`)
  try {
    const text: string = msg?.content ?? ''
    // một số model vẫn bọc JSON trong ```json … ``` dù đã yêu cầu JSON thuần → luôn gỡ khung
    return { data: extractJson(text) as T, model: j?.model ?? model }
  } catch {
    throw new CompatError(`Không đọc được câu trả lời của ${p.label}. Bấm Thử lại hoặc đổi model.`)
  }
}

/** tương thích tên cũ */
export const hasOpenAI = () => hasProvider('openai')
export const openaiJson = <T,>(prompt: string, schema: object) => compatJson<T>('openai', prompt, schema)
