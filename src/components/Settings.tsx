import { useEffect, useState } from 'react'
import { getSetting, setSetting } from '../lib/db'
import { listModels } from '../lib/gemini'

/** Chọn model mặc định: ưu tiên bản "flash" mới nhất, ổn định (rẻ & nhanh, đủ tốt cho tra từ). */
function pickDefault(models: string[]) {
  const stable = models.filter((m) => !/preview|exp|tts|image|live|embedding|audio|thinking/i.test(m))
  const flash = stable.filter((m) => /flash/.test(m) && !/lite/.test(m))
  const byVersion = (a: string, b: string) =>
    parseFloat(b.match(/gemini-(\d+(\.\d+)?)/)?.[1] ?? '0') - parseFloat(a.match(/gemini-(\d+(\.\d+)?)/)?.[1] ?? '0')
  return flash.sort(byVersion)[0] ?? stable.sort(byVersion)[0] ?? models[0] ?? ''
}

export function Settings({ onDone }: { onDone: () => void }) {
  const [key, setKey] = useState('')
  const [model, setModel] = useState('')
  const [models, setModels] = useState<string[]>([])
  const [status, setStatus] = useState('')
  const [show, setShow] = useState(false)

  useEffect(() => {
    ;(async () => {
      const k = await getSetting('geminiKey')
      const m = await getSetting('geminiModel')
      setKey(k)
      setModel(m)
      if (k) listModels(k).then(setModels).catch(() => {})
    })()
  }, [])

  async function check() {
    setStatus('Đang kiểm tra key…')
    try {
      const ms = await listModels(key.trim())
      setModels(ms)
      const m = model && ms.includes(model) ? model : pickDefault(ms)
      setModel(m)
      await setSetting('geminiKey', key.trim())
      await setSetting('geminiModel', m)
      setStatus(`✓ Key hợp lệ · đang dùng ${m}`)
    } catch (e) {
      setStatus('⚠︎ ' + (e as Error).message)
    }
  }

  async function chooseModel(m: string) {
    setModel(m)
    await setSetting('geminiModel', m)
    setStatus(`✓ Đã chọn ${m}`)
  }

  return (
    <div className="settings">
      <h2>Cài đặt</h2>

      <section className="card">
        <h3>Gemini API key</h3>
        <p className="muted small">
          Lấy key tại <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">aistudio.google.com/apikey</a>.
          Key chỉ lưu trong trình duyệt này, không gửi đi đâu ngoài Google.
        </p>
        <div className="key-row">
          <input
            type={show ? 'text' : 'password'}
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder="Dán API key vào đây"
            autoComplete="off"
            spellCheck={false}
          />
          <button className="btn ghost" onClick={() => setShow((s) => !s)}>{show ? 'Ẩn' : 'Hiện'}</button>
          <button className="btn primary" onClick={check} disabled={!key.trim()}>Lưu & kiểm tra</button>
        </div>
        {status && <p className="status">{status}</p>}
      </section>

      {models.length > 0 && (
        <section className="card">
          <h3>Model</h3>
          <p className="muted small">Bản "flash" nhanh và rẻ, phù hợp để tra từ. Bản "pro" giải thích kỹ hơn nhưng chậm và tốn lượt hơn.</p>
          <select value={model} onChange={(e) => chooseModel(e.target.value)}>
            {models.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
        </section>
      )}

      <section className="card">
        <h3>Lưu ý riêng tư</h3>
        <p className="muted small">
          Khi tra từ, câu chứa từ đó được gửi tới Google Gemini. Không dán thông tin bệnh nhân vào ô "Hỏi thêm".
          Sách, flashcard và ghi chú chỉ nằm trong trình duyệt này.
        </p>
      </section>

      <button className="btn" onClick={onDone}>← Quay lại</button>
    </div>
  )
}
