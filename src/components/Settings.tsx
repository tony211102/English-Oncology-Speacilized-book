import { useEffect, useState } from 'react'
import { getSetting, setSetting } from '../lib/db'
import { listModels, type ProviderOrder } from '../lib/gemini'
import { listOpenAIModels, pickDefaultOpenAI } from '../lib/openai'

/** Chọn model mặc định: ưu tiên bản "flash" mới nhất, ổn định (rẻ & nhanh, đủ tốt cho tra từ). */
function pickDefault(models: string[]) {
  const stable = models.filter((m) => !/preview|exp|tts|image|live|embedding|audio|thinking|omni/i.test(m))
  const flash = stable.filter((m) => /flash/.test(m) && !/lite/.test(m))
  const byVersion = (a: string, b: string) =>
    parseFloat(b.match(/gemini-(\d+(\.\d+)?)/)?.[1] ?? '0') - parseFloat(a.match(/gemini-(\d+(\.\d+)?)/)?.[1] ?? '0')
  return flash.sort(byVersion)[0] ?? stable.sort(byVersion)[0] ?? models[0] ?? ''
}

interface ProviderBoxProps {
  title: string
  help: React.ReactNode
  placeholder: string
  keyName: string
  modelName: string
  list: (key: string) => Promise<string[]>
  pick: (models: string[]) => string
  modelHelp: string
}

/** Ô nhập key + chọn model cho một nhà cung cấp AI */
function ProviderBox({ title, help, placeholder, keyName, modelName, list, pick, modelHelp }: ProviderBoxProps) {
  const [key, setKey] = useState('')
  const [model, setModel] = useState('')
  const [models, setModels] = useState<string[]>([])
  const [status, setStatus] = useState('')
  const [show, setShow] = useState(false)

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
      const m = model && ms.includes(model) ? model : pick(ms)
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
            {models.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
          {key && <button className="link-btn danger" onClick={remove}>Xoá key</button>}
        </div>
      )}
      {models.length > 0 && <p className="muted small">{modelHelp}</p>}
    </section>
  )
}

const ORDERS: { id: ProviderOrder; label: string; desc: string }[] = [
  { id: 'gemini-first', label: 'Gemini trước, OpenAI dự phòng', desc: 'Gemini lỗi/quá tải/chậm quá 10 giây → tự chuyển sang OpenAI.' },
  { id: 'openai-first', label: 'OpenAI trước, Gemini dự phòng', desc: 'Thường nhanh & ổn định hơn; tốn tiền OpenAI cho mỗi lượt tra.' },
  { id: 'gemini-only', label: 'Chỉ dùng Gemini', desc: '' },
  { id: 'openai-only', label: 'Chỉ dùng OpenAI', desc: '' },
]

export function Settings({ onDone }: { onDone: () => void }) {
  const [order, setOrder] = useState<ProviderOrder>('gemini-first')
  useEffect(() => {
    getSetting('providerOrder').then((o) => o && setOrder(o as ProviderOrder))
  }, [])

  return (
    <div className="settings">
      <h2>Cài đặt</h2>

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
        list={listModels}
        pick={pickDefault}
        modelHelp='Bản "flash" giải thích tốt; bản "flash-lite" nhanh hơn, ít bị quá tải hơn.'
      />

      <ProviderBox
        title="OpenAI API key (dự phòng / ưu tiên)"
        help={
          <>
            Lấy key tại <a href="https://platform.openai.com/api-keys" target="_blank" rel="noreferrer">platform.openai.com/api-keys</a>{' '}
            và nạp tiền ở mục Billing. Gói ChatGPT Plus <b>không</b> áp dụng cho API.
          </>
        }
        placeholder="Dán OpenAI API key (bắt đầu bằng sk-…)"
        keyName="openaiKey"
        modelName="openaiModel"
        list={listOpenAIModels}
        pick={pickDefaultOpenAI}
        modelHelp='Bản "mini" nhanh & rẻ, đủ tốt cho tra từ. Bản "nano" rẻ nhất nhưng giải thích sơ sài hơn.'
      />

      <section className="card">
        <h3>Thứ tự dùng AI</h3>
        <div className="order-list">
          {ORDERS.map((o) => (
            <label key={o.id} className={`order-item ${order === o.id ? 'on' : ''}`}>
              <input
                type="radio"
                name="order"
                checked={order === o.id}
                onChange={async () => {
                  setOrder(o.id)
                  await setSetting('providerOrder', o.id)
                }}
              />
              <div>
                <div>{o.label}</div>
                {o.desc && <div className="muted small">{o.desc}</div>}
              </div>
            </label>
          ))}
        </div>
        <p className="muted small">Nguồn nào chưa có key sẽ tự bỏ qua. Từ đã tra rồi được lưu lại, lần sau hiện ngay không tốn lượt.</p>
      </section>

      <section className="card">
        <h3>Lưu ý riêng tư</h3>
        <p className="muted small">
          Key chỉ lưu trong trình duyệt này. Khi tra từ, câu chứa từ đó được gửi tới Google/OpenAI.
          Không dán thông tin bệnh nhân vào ô "Hỏi thêm". Sách, flashcard và ghi chú chỉ nằm trong trình duyệt này.
        </p>
      </section>

      <button className="btn" onClick={onDone}>← Quay lại</button>
    </div>
  )
}
