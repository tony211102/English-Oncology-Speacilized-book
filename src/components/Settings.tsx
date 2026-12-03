import { useEffect, useState } from 'react'
import { getSetting, setSetting } from '../lib/db'
import { getProviderSlots, listModels, PROVIDER_LABEL, type ProviderSlot } from '../lib/gemini'
import { listOpenAIModels, listRouterModels, pickDefaultOpenAI, pickDefaultRouter, type RouterModel } from '../lib/openai'
import { BackupBox } from './BackupBox'

/** Chọn model Gemini mặc định: bản "flash" mới nhất, ổn định. */
function pickDefaultGemini(models: string[]) {
  const stable = models.filter((m) => !/preview|exp|tts|image|live|embedding|audio|thinking|omni/i.test(m))
  const flash = stable.filter((m) => /flash/.test(m) && !/lite/.test(m))
  const v = (m: string) => parseFloat(m.match(/gemini-(\d+(\.\d+)?)/)?.[1] ?? '0')
  return flash.sort((a, b) => v(b) - v(a))[0] ?? stable[0] ?? models[0] ?? ''
}

interface ModelOpt {
  id: string
  free?: boolean
  structured?: boolean
}

interface ProviderBoxProps {
  title: string
  help: React.ReactNode
  placeholder: string
  keyName: string
  modelName: string
  list: (key: string) => Promise<ModelOpt[]>
  pick: (models: ModelOpt[]) => string
  modelHelp: React.ReactNode
  /** hiện ô "chỉ model miễn phí" (OpenRouter) */
  freeFilter?: boolean
}

/** Ô nhập key + chọn model cho một nguồn AI */
function ProviderBox({ title, help, placeholder, keyName, modelName, list, pick, modelHelp, freeFilter }: ProviderBoxProps) {
  const [key, setKey] = useState('')
  const [model, setModel] = useState('')
  const [models, setModels] = useState<ModelOpt[]>([])
  const [status, setStatus] = useState('')
  const [show, setShow] = useState(false)
  const [onlyFree, setOnlyFree] = useState(true)

  useEffect(() => {
    ;(async () => {
      const k = await getSetting(keyName)
      setKey(k)
      setModel(await getSetting(modelName))
      if (k) list(k).then(setModels).catch(() => {})
    })()
  }, [keyName, modelName, list])

  async function check() {
    setStatus('Đang kiểm tra key…')
    try {
      const ms = await list(key.trim())
      if (!ms.length) throw new Error('Key hợp lệ nhưng không thấy model nào dùng được.')
      setModels(ms)
      const m = model && ms.some((x) => x.id === model) ? model : pick(ms)
      setModel(m)
      await setSetting(keyName, key.trim())
      await setSetting(modelName, m)
      setStatus(`✓ Key hợp lệ · đang dùng ${m}`)
    } catch (e) {
      setStatus('⚠︎ ' + (e as Error).message)
    }
  }

  async function remove() {
    if (!confirm(`Xoá ${title} khỏi trình duyệt này?`)) return
    await setSetting(keyName, '')
    await setSetting(modelName, '')
    setKey('')
    setModel('')
    setModels([])
    setStatus('Đã xoá key.')
  }

  const shown = freeFilter && onlyFree ? models.filter((m) => m.free || m.id === model) : models
  const label = (m: ModelOpt) =>
    m.id + (freeFilter ? (m.free ? '  · miễn phí' : '  · trả phí') + (m.structured === false ? ' · (JSON kém)' : '') : '')

  return (
    <section className="card">
      <h3>{title}</h3>
      <p className="muted small">{help}</p>
      <div className="key-row">
        <input
          type={show ? 'text' : 'password'}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
        />
        <button className="btn ghost" onClick={() => setShow((s) => !s)}>{show ? 'Ẩn' : 'Hiện'}</button>
        <button className="btn primary" onClick={check} disabled={!key.trim()}>Lưu & kiểm tra</button>
      </div>
      {status && <p className="status">{status}</p>}
      {models.length > 0 && (
        <div className="model-row">
          <label className="small muted">Model:</label>
          <select
            value={model}
            onChange={async (e) => {
              setModel(e.target.value)
              await setSetting(modelName, e.target.value)
              setStatus(`✓ Đã chọn ${e.target.value}`)
            }}
          >
            {shown.map((m) => (
              <option key={m.id} value={m.id}>{label(m)}</option>
            ))}
          </select>
          {freeFilter && (
            <label className="small muted">
              <input type="checkbox" checked={onlyFree} onChange={(e) => setOnlyFree(e.target.checked)} /> chỉ model miễn phí
            </label>
          )}
          {key && <button className="link-btn danger" onClick={remove}>Xoá key</button>}
        </div>
      )}
      {models.length > 0 && <p className="muted small">{modelHelp}</p>}
    </section>
  )
}

const geminiList = async (k: string) => (await listModels(k)).map((id) => ({ id }))
const openaiList = async (k: string) => (await listOpenAIModels(k)).map((id) => ({ id }))
const routerList = (k: string): Promise<ModelOpt[]> => listRouterModels(k)

function ProviderOrder() {
  const [slots, setSlots] = useState<ProviderSlot[]>([])
  const [ready, setReady] = useState<Record<string, boolean>>({})

  useEffect(() => {
    getProviderSlots().then(setSlots)
    const t = setInterval(async () => {
      setReady({
        gemini: !!(await getSetting('geminiKey')),
        openrouter: !!(await getSetting('openrouterKey')),
        openai: !!(await getSetting('openaiKey')),
      })
    }, 1000)
    return () => clearInterval(t)
  }, [])

  async function save(next: ProviderSlot[]) {
    setSlots(next)
    await setSetting('providerSlots', JSON.stringify(next))
  }
  function move(i: number, d: number) {
    const j = i + d
    if (j < 0 || j >= slots.length) return
    const next = [...slots]
    ;[next[i], next[j]] = [next[j], next[i]]
    save(next)
  }

  return (
    <section className="card">
      <h3>Thứ tự dùng AI</h3>
      <p className="muted small">App hỏi nguồn số 1 trước; nếu lỗi, quá tải hoặc chậm thì tự chuyển sang nguồn kế tiếp.</p>
      <div className="order-list">
        {slots.map((s, i) => (
          <div key={s.id} className={`order-item ${s.on ? 'on' : ''}`}>
            <span className="order-num">{i + 1}</span>
            <label className="order-name">
              <input type="checkbox" checked={s.on} onChange={(e) => save(slots.map((x) => (x.id === s.id ? { ...x, on: e.target.checked } : x)))} />
              {PROVIDER_LABEL[s.id]}
            </label>
            <span className="muted small">{ready[s.id] ? '✓ đã có key' : 'chưa có key – sẽ bỏ qua'}</span>
            <span className="spacer" />
            <button className="icon-btn" onClick={() => move(i, -1)} disabled={i === 0} title="Lên">↑</button>
            <button className="icon-btn" onClick={() => move(i, 1)} disabled={i === slots.length - 1} title="Xuống">↓</button>
          </div>
        ))}
      </div>
      <p className="muted small">Từ đã tra rồi được lưu lại, lần sau hiện ngay không tốn lượt.</p>
    </section>
  )
}

export function Settings({ onDone }: { onDone: () => void }) {
  return (
    <div className="settings">
      <h2>Cài đặt</h2>

      <ProviderOrder />

      <ProviderBox
        title="Gemini API key"
        help={
          <>
            Lấy key tại <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">aistudio.google.com/apikey</a>.
            Gói Gemini Plus/Pro trong app Gemini <b>không</b> áp dụng cho key này.
          </>
        }
        placeholder="Dán Gemini API key"
        keyName="geminiKey"
        modelName="geminiModel"
        list={geminiList}
        pick={(ms) => pickDefaultGemini(ms.map((m) => m.id))}
        modelHelp='Bản "flash" giải thích tốt; bản "flash-lite" nhanh hơn, ít bị quá tải hơn.'
      />

      <ProviderBox
        title="OpenRouter API key (có model miễn phí)"
        help={
          <>
            Lấy key tại <a href="https://openrouter.ai/keys" target="_blank" rel="noreferrer">openrouter.ai/keys</a>.
            Model có đuôi <code>:free</code> dùng miễn phí, không cần nạp tiền (giới hạn số lượt/ngày).
          </>
        }
        placeholder="Dán OpenRouter API key (bắt đầu bằng sk-or-…)"
        keyName="openrouterKey"
        modelName="openrouterModel"
        list={routerList}
        pick={(ms) => pickDefaultRouter(ms as RouterModel[])}
        freeFilter
        modelHelp={
          <>
            App tự chọn một model miễn phí hỗ trợ trả lời có cấu trúc. Nếu model hay báo "giới hạn lượt" hoặc giải thích chưa tốt, thử đổi
            sang model miễn phí khác (ưu tiên dòng google/gemini, openai/gpt, deepseek, qwen, llama).
          </>
        }
      />

      <ProviderBox
        title="OpenAI API key (trả phí)"
        help={
          <>
            Lấy key tại <a href="https://platform.openai.com/api-keys" target="_blank" rel="noreferrer">platform.openai.com/api-keys</a>{' '}
            và nạp tiền ở mục Billing. Gói ChatGPT Plus <b>không</b> áp dụng cho API.
          </>
        }
        placeholder="Dán OpenAI API key (bắt đầu bằng sk-…)"
        keyName="openaiKey"
        modelName="openaiModel"
        list={openaiList}
        pick={(ms) => pickDefaultOpenAI(ms.map((m) => m.id))}
        modelHelp='Bản "mini" nhanh & rẻ, đủ tốt cho tra từ.'
      />

      <BackupBox />

      <section className="card">
        <h3>Lưu ý riêng tư</h3>
        <p className="muted small">
          Key chỉ lưu trong trình duyệt này (file sao lưu không chứa key, trừ khi bạn tự tick “Kèm API key”). Khi tra từ, câu chứa từ đó được gửi tới nguồn AI đang dùng (Google / OpenRouter / OpenAI).
          Một số model miễn phí trên OpenRouter có thể dùng dữ liệu để cải thiện model — không dán thông tin bệnh nhân vào ô "Hỏi thêm".
        </p>
      </section>

      <button className="btn" onClick={onDone}>← Quay lại</button>
    </div>
  )
}
