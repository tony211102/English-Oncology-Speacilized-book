import { useRef, useState } from 'react'
import { describeBackup, downloadBackup, parseBackup, restoreBackup } from '../lib/backup'

const mb = (n: number) => (n / 1024 / 1024).toFixed(1) + ' MB'

/** Ô "Sao lưu & khôi phục" trong trang Cài đặt. */
export function BackupBox() {
  const [withPdf, setWithPdf] = useState(true)
  const [withKeys, setWithKeys] = useState(false)
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')
  const file = useRef<HTMLInputElement>(null)

  async function save() {
    setBusy('Đang tạo file sao lưu…')
    setMsg('')
    try {
      const r = await downloadBackup({ withPdf, withKeys })
      setMsg(`✓ Đã tải file sao lưu (${mb(r.size)}): ${r.books} sách, ${r.cards} flashcard.`)
    } catch (e) {
      setMsg(`Lỗi: ${(e as Error).message}`)
    }
    setBusy('')
  }

  async function restore(files: FileList | null) {
    const f = files?.[0]
    if (!f) return
    setMsg('')
    try {
      setBusy('Đang đọc file…')
      const data = parseBackup(await f.text())
      setBusy('')
      const ok = confirm(
        describeBackup(data) +
          '\n\n⚠ Khôi phục sẽ THAY TOÀN BỘ dữ liệu hiện có trong trình duyệt này (sách, thẻ, ghi chú, tiến độ).' +
          '\nNếu cần giữ dữ liệu hiện tại, hãy bấm "Huỷ" và tải một bản sao lưu trước.\n\nTiếp tục khôi phục?',
      )
      if (!ok) return
      setBusy('Đang khôi phục…')
      const r = await restoreBackup(data)
      setMsg(
        `✓ Đã khôi phục ${r.books} sách.` +
          (r.missing ? ` ${r.missing} sách chưa có file PDF – vào Thư viện, bấm vào sách để chọn lại file.` : ''),
      )
    } catch (e) {
      setMsg(`Lỗi: ${(e as Error).message}`)
    } finally {
      setBusy('')
    }
  }

  return (
    <section className="card">
      <h3>Sao lưu & khôi phục</h3>
      <p className="muted small">
        Dữ liệu (sách, flashcard, ghi chú, tiến độ, câu hỏi quiz) chỉ nằm trong trình duyệt này. Tải file sao lưu để cất giữ,
        hoặc để chuyển sang máy / trình duyệt / địa chỉ web khác.
      </p>
      <div className="backup-row">
        <label>
          <input type="checkbox" checked={withPdf} onChange={(e) => setWithPdf(e.target.checked)} /> Kèm file PDF (file lớn hơn)
        </label>
        <label title="File sao lưu sẽ chứa key – đừng gửi file đó cho người khác">
          <input type="checkbox" checked={withKeys} onChange={(e) => setWithKeys(e.target.checked)} /> Kèm API key
        </label>
      </div>
      {withKeys && <p className="small" style={{ color: 'var(--danger)' }}>⚠ File sẽ chứa API key của bạn – không gửi file này cho ai, không đưa lên mạng.</p>}
      <div className="backup-row">
        <button className="btn primary" disabled={!!busy} onClick={save}>⤓ Tải file sao lưu</button>
        <button className="btn" disabled={!!busy} onClick={() => file.current?.click()}>⤒ Khôi phục từ file…</button>
        <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => { void restore(e.target.files); e.target.value = '' }} />
        {busy && <span className="muted small">{busy}</span>}
      </div>
      {msg && <p className="small">{msg}</p>}
    </section>
  )
}
