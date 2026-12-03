import { db, getSetting, type Explanation } from './db'

const API = 'https://generativelanguage.googleapis.com/v1beta'

export class GeminiError extends Error {}

async function credentials() {
  const key = await getSetting('geminiKey')
  const model = await getSetting('geminiModel')
  if (!key) throw new GeminiError('Chưa có Gemini API key. Vào ⚙︎ Cài đặt để dán key.')
  if (!model) throw new GeminiError('Chưa chọn model Gemini. Vào ⚙︎ Cài đặt để chọn.')
  return { key, model }
}

/** Liệt kê các model Gemini mà key này dùng được (để không phải đoán tên model). */
export async function listModels(key: string): Promise<string[]> {
  const res = await fetch(`${API}/models?pageSize=200`, {
    headers: { 'x-goog-api-key': key },
  })
  if (!res.ok) throw new GeminiError(await errorText(res))
  const data = await res.json()
  return (data.models ?? [])
    .filter(
      (m: { name: string; supportedGenerationMethods?: string[] }) =>
        m.name.includes('gemini') &&
        m.supportedGenerationMethods?.includes('generateContent'),
    )
    .map((m: { name: string }) => m.name.replace('models/', ''))
}

async function errorText(res: Response) {
  try {
    const j = await res.json()
    const msg: string = j?.error?.message ?? res.statusText
    if (res.status === 429) return 'Đã vượt giới hạn lượt dùng Gemini (gói miễn phí). Đợi một lát rồi thử lại.'
    if (res.status === 400 && /API key/i.test(msg)) return 'API key không hợp lệ. Kiểm tra lại trong ⚙︎ Cài đặt.'
    return `Gemini báo lỗi (${res.status}): ${msg}`
  } catch {
    return `Gemini báo lỗi (${res.status})`
  }
}

async function generateJson<T>(prompt: string, schema: object): Promise<T> {
  const { key, model } = await credentials()
  const res = await fetch(`${API}/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
        responseSchema: schema,
      },
    }),
  })
  if (!res.ok) throw new GeminiError(await errorText(res))
  const data = await res.json()
  const text: string | undefined = data?.candidates?.[0]?.content?.parts
    ?.map((p: { text?: string }) => p.text ?? '')
    .join('')
  if (!text) throw new GeminiError('Gemini không trả về nội dung. Thử lại.')
  try {
    return JSON.parse(text) as T
  } catch {
    throw new GeminiError('Không đọc được câu trả lời của Gemini. Thử lại.')
  }
}

const S = (description: string) => ({ type: 'STRING', description })

const explanationSchema = {
  type: 'OBJECT',
  properties: {
    term: S('Từ/cụm từ đúng như trong câu'),
    lemma: S('Dạng gốc (từ điển) của từ/cụm từ'),
    partOfSpeech: S('Từ loại bằng tiếng Việt, vd: danh từ, tính từ, cụm danh từ'),
    ipa: S('Phiên âm IPA kiểu Anh-Mỹ, có dấu gạch chéo, vd: /ˈθaɪrɔɪd/'),
    meaningVi: S('Nghĩa ngắn gọn tiếng Việt (thuật ngữ y khoa chuẩn VN), tối đa 12 từ'),
    meaningEn: S('Short English definition, max 15 words'),
    contextVi: S('Giải thích chi tiết bằng tiếng Việt: trong câu này từ mang nghĩa gì, vì sao, liên hệ y khoa. 2–4 câu'),
    contextEn: S('Detailed English explanation of the meaning in this exact sentence. 2–3 sentences'),
    sentenceVi: S('Dịch cả câu sang tiếng Việt tự nhiên, đúng thuật ngữ y khoa'),
    sentenceEn: S('Paraphrase the sentence in simpler English'),
    notes: S('Tuỳ chọn: viết tắt đầy đủ, từ đồng nghĩa, lưu ý dễ nhầm. Để trống nếu không có'),
  },
  required: ['term', 'lemma', 'partOfSpeech', 'ipa', 'meaningVi', 'meaningEn', 'contextVi', 'contextEn', 'sentenceVi', 'sentenceEn'],
}

/** Giải thích một từ/cụm từ trong ngữ cảnh câu. Có bộ nhớ đệm. */
export async function explainTerm(term: string, sentence: string, bookTitle: string): Promise<Explanation> {
  const cacheKey = `${term.toLowerCase()}||${sentence}`
  const cached = await db.lookups.get(cacheKey)
  if (cached) return cached.result

  const prompt = `Bạn là trợ giảng tiếng Anh y khoa cho một bác sĩ nội trú ung thư người Việt đang đọc sách chuyên ngành "${bookTitle}".

Người đọc vừa chọn: "${term}"
Câu chứa nó: "${sentence}"

Hãy giải thích đúng NGHĨA TRONG NGỮ CẢNH CÂU NÀY (không liệt kê mọi nghĩa trong từ điển).
- Dùng thuật ngữ y khoa tiếng Việt chuẩn đang dùng ở Việt Nam; nếu là viết tắt thì ghi tên đầy đủ.
- Nếu là cụm từ/thuật ngữ nhiều chữ, giải thích cả cụm.
- Chỉ dựa vào câu đã cho và kiến thức y khoa phổ thông; không bịa số liệu.`

  const result = await generateJson<Explanation>(prompt, explanationSchema)
  await db.lookups.put({ key: cacheKey, result, createdAt: Date.now() })
  return result
}

/** Hỏi tự do về đoạn đang đọc (trả về văn bản thường). */
export async function askAboutPassage(question: string, passage: string, bookTitle: string): Promise<string> {
  const r = await generateJson<{ answer: string }>(
    `Bạn là trợ giảng y khoa cho bác sĩ nội trú ung thư người Việt đang đọc "${bookTitle}".
Đoạn văn đang đọc:
"""${passage}"""

Câu hỏi: ${question}

Trả lời bằng tiếng Việt, rõ ràng, ngắn gọn; giữ thuật ngữ tiếng Anh quan trọng trong ngoặc. Dựa vào đoạn văn; nếu phải dùng kiến thức ngoài đoạn văn thì nói rõ.`,
    { type: 'OBJECT', properties: { answer: S('Câu trả lời') }, required: ['answer'] },
  )
  return r.answer
}
