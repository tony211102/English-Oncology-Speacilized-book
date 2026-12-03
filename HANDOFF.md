# MedReader — Bàn giao cho phiên làm việc mới

> Cập nhật: 2026-12-03. Người dùng là bác sĩ nội trú Ung thư, **lần đầu làm web app** → giải thích bằng tiếng Việt, từng bước, không giả định kiến thức lập trình. Hỏi trước khi làm việc có ảnh hưởng ra ngoài (tạo repo GitHub, đưa lên mạng).

## 1. Mục tiêu sản phẩm
Web app cá nhân để **đọc sách y khoa tiếng Anh (PDF có chữ)** ngay trên trình duyệt:
- Bấm 1 từ / bôi đen cụm từ → sidebar giải thích **song ngữ Việt + Anh**: nghĩa ngắn, phiên âm IPA, nghĩa **theo ngữ cảnh câu** (chi tiết), dịch cả câu, phát âm 🔊.
- Lưu từ vào **flashcard**, ôn lại theo **FSRS**.
- **Quiz tiếng Anh** cuối mỗi mục (hoặc mỗi 1–2 trang) kiểm tra hiểu + vận dụng.
- **Thanh tiến độ 4 mức**: đã vận dụng / hiểu / chưa hiểu / cần đọc lại.
- **Ghi chú theo chương/mục**, highlight nhiều màu.
- Triển khai dạng **web tĩnh, có link là vào được** (GitHub Pages). AI dùng **Gemini** (key người dùng tự dán trong app).

## 2. Quyết định đã chốt (không hỏi lại)
| Chủ đề | Quyết định |
|---|---|
| Loại PDF | PDF có chữ (không cần OCR) |
| Triển khai | Web tĩnh trên GitHub Pages; tài khoản GitHub: `tony211102` (đã `gh auth login` trên máy, HTTPS) |
| Lưu dữ liệu | IndexedDB trong trình duyệt (Dexie). Không có server. Sách không rời máy (bản quyền) |
| AI | Gemini REST API gọi thẳng từ trình duyệt; key lưu trong IndexedDB, **không** nằm trong code |
| Ngôn ngữ giải thích | Việt + Anh; nghĩa ngắn + giải thích chi tiết theo ngữ cảnh câu |
| Tính năng đã chọn | Phát âm TTS, highlight nhiều màu, hỏi tự do về đoạn, gạch chân từ đã lưu flashcard, quiz có giải thích + số trang, flashcard có câu gốc + FSRS + xuất Anki, trang tổng quan (thẻ cần ôn, streak), ghi chú theo chương |
| Từ viết tắt | Phải hiện dạng đầy đủ EN + thuật ngữ VI (vd PTC = Papillary Thyroid Cancer = ung thư tuyến giáp thể nhú) |
| Highlight | Bôi đen → chọn màu sáng (vàng, xanh lá, xanh dương, hồng, cam), không che chữ |

## 3. Vị trí & cách chạy
- Code: `~/Projects/med-reader` (cố ý để **ngoài OneDrive**). Git local, nhánh `main`, **chưa có remote / chưa push**.
- Sách mẫu: `samples/Abeloff's Clinical Oncology_1432-1476.pdf` (chương 68 – Cancer of the Endocrine System, 45 trang, 2 cột, **không có bookmark/outline**). `samples/` và `*.pdf` nằm trong `.gitignore` — **không bao giờ commit**.
- Chạy thử: `npm run dev` trong thư mục dự án (cổng 5173). Trong app Claude desktop đã có cấu hình `.claude/launch.json` tên `med-reader` ở thư mục làm việc OneDrive (chạy `npm --prefix ~/Projects/med-reader run dev`).
- Build: `npm run build` (tsc + vite). `vite.config.ts` đặt `base: './'` để chạy trên GitHub Pages.
- Mẹo test khi dev: Vite phục vụ được `/samples/<file>.pdf`, có thể fetch rồi gán vào `<input type=file>` để tải sách vào app tự động.
- Máy: macOS (Apple Silicon), Node v26, Homebrew, Git, GitHub CLI `gh` đã cài.

## 4. Công nghệ
React 19 + TypeScript + Vite 8 · `pdfjs-dist` 6 (canvas + `TextLayer`) · Dexie 4 (+ `dexie-react-hooks`) · `ts-fsrs` 6 · Web Speech API (TTS) · CSS Custom Highlight API (tô từ khi rê chuột). Không dùng router (hash route tự viết trong `App.tsx`). Không có StrictMode (tránh mở PDF 2 lần).

## 5. Cấu trúc code
| File | Vai trò |
|---|---|
| `src/App.tsx` | Hash routing: `#/` thư viện, `#/read/:id`, `#/cards`, `#/settings`; banner khi chưa có key |
| `src/lib/db.ts` | Dexie DB `med-reader`. Bảng: `books`, `lookups` (cache), `cards` (có sẵn trường `fsrs`), `settings`, `annotations` (v2). Hằng `HIGHLIGHT_COLORS` |
| `src/lib/gemini.ts` | `listModels`, `explainTerm` (schema JSON, cache key `v2|term||sentence`), `askAboutPassage`. Retry + model dự phòng + "sticky model" 10 phút + `thinkingLevel: 'minimal'` (tự bỏ nếu model báo 400) + timeout 15/25s |
| `src/lib/textContext.ts` | Ghép các span của text layer → chuỗi; tách câu (xử lý gạch đầu dòng •, e.g., et al.); `wordBoundsAt`, `pickWordAt`, `pickSelection`, `selectionRects` (toạ độ highlight theo tỉ lệ 0–1, gộp theo dòng) |
| `src/lib/abbr.ts` | Tìm chỗ sách định nghĩa viết tắt dạng "… (PTC)" trên toàn PDF → gửi kèm Gemini |
| `src/lib/pdf.ts` | Cấu hình worker pdf.js, `openPdf(blob)` |
| `src/lib/tts.ts` | `speak(text, rate)` giọng en-US |
| `src/components/Library.tsx` | Kéo-thả PDF, kiểm tra PDF có chữ, danh sách sách, đổi tên/xoá (xoá kèm cards + annotations) |
| `src/components/Reader.tsx` | Trình đọc: cuộn liên tục, lazy render, zoom, nhớ trang, rê chuột tô 1 từ, bấm từ → tra, bôi đen → thanh màu (highlight / 📝 ghi chú / 🔍 tra nghĩa), nút 📝 Ghi chú |
| `src/components/PageView.tsx` | 1 trang: canvas + lớp highlight (`mix-blend-mode: multiply`) + text layer + gạch chân từ đã lưu + ghim 📝 |
| `src/components/LookupPanel.tsx` | Sidebar tra từ: khối "Viết tắt của", nghĩa VI/EN, ngữ cảnh, câu gốc + dịch, ô hỏi thêm, lưu/bỏ flashcard |
| `src/components/NotesPanel.tsx` | Ghi chú nhóm theo mục; `loadSections` (outline PDF, nếu không có thì `detectHeadings` đoán tiêu đề theo font hiếm/đậm, bỏ header lặp, sắp theo trang → cột → độ cao qua `posKey`); lọc màu; xuất Markdown; ghi chú tự do |
| `src/components/Settings.tsx` | Dán key, liệt kê model khả dụng, tự chọn model flash mới nhất ổn định |
| `src/components/CardsList.tsx` | Danh sách flashcard (chưa có chế độ ôn) |

## 6. Trạng thái
**Đã xong & đã test trong trình duyệt:** thư viện, đọc PDF, tra từ (Gemini trả kết quả đúng, gồm từ viết tắt), tách câu, gạch chân từ đã lưu, rê chuột tô đúng 1 từ, highlight màu, bảng ghi chú nhóm theo ~90 mục tự nhận diện, retry/dự phòng model.

**Chưa test kỹ:** xuất Markdown, ghi chú tự do, đổi màu trong bảng ghi chú, giao diện màn hình rộng (khung trình duyệt lúc test hẹp ~800px → sidebar hiện dạng bottom-sheet).

**Hạn chế đã biết:**
- `detectHeadings` còn lẫn vài dòng không phải tiêu đề (tên tác giả, tiêu đề bảng).
- Text layer: khoảng trắng giữa span có thể khiến bấm vào lề không ra từ (đúng như mong muốn).
- Bundle ~790 kB (cảnh báo chunk size) — chưa cần xử lý.
- Dữ liệu chỉ nằm trong 1 trình duyệt → cần tính năng sao lưu/nhập.

## 7. Gemini: tình trạng & lưu ý
- Key đang dùng **gói miễn phí**. Ngày 2026-12-03 đo được: các model `gemini-3.x-flash` và `flash-latest` liên tục **503 (quá tải)**; bản `flash-lite` thường còn chạy nhưng cũng lúc 503; `gemini-pro-latest` và có lúc `3.8-flash` trả **429 (hết quota)**; `gemini-2.5-flash` trả 404 (không mở cho người dùng mới).
- Model mặc định đang lưu: `gemini-3.8-flash`. Danh sách model được lưu ở setting `geminiModels`.
- `thinkingConfig.thinkingLevel: 'minimal'` được chấp nhận; `thinkingBudget: 0` bị 400 trên model 3.5-flash-lite.
- Sau cải tiến: tra 1 từ mới ≈ 7 giây lúc quá tải (trước đó 30 giây+ hoặc lỗi).
- **Khuyến nghị cho người dùng:** bật thanh toán (billing) cho key trên Google AI Studio để lên gói trả phí → ưu tiên cao hơn khi quá tải, giới hạn lượt lớn hơn, dữ liệu không dùng để huấn luyện. Chi phí tra từ rất nhỏ; xem bảng giá chính thức của Google, đặt giới hạn chi tiêu.

## 8. Việc tiếp theo (thứ tự đề xuất)
1. **Hỏi người dùng** đã thử highlight/ghi chú/viết tắt chưa, có góp ý gì → sửa trước.
2. **Tăng tốc tra từ hơn nữa** (ý tưởng chưa làm):
   - "Tra trước": khi mở 1 trang, gọi 1 request giải thích các thuật ngữ/viết tắt chính của trang → lưu cache → bấm là có ngay.
   - Streaming (`streamGenerateContent`) để hiện nghĩa ngắn trước.
   - Nút trong Cài đặt chọn nhanh "flash-lite (nhanh)" / "flash (kỹ hơn)".
3. **Giai đoạn 2 – Flashcard FSRS:** màn hình ôn (mặt trước: từ + câu gốc che từ; mặt sau: nghĩa), 4 nút Again/Hard/Good/Easy dùng `ts-fsrs`, đếm thẻ cần ôn hôm nay, xuất Anki (CSV/TSV).
4. **Giai đoạn 3 – Quiz + tiến độ:** khi đọc hết 1 mục (dựa vào `sections`) hoặc mỗi 2 trang → Gemini tạo 3–5 câu hỏi tiếng Anh (nhớ/hiểu + 1 câu tình huống lâm sàng) **chỉ từ đoạn vừa đọc**, có giải thích + số trang; kết quả gợi ý mức tiến độ (đã vận dụng/hiểu/chưa hiểu/cần đọc lại), người dùng sửa tay được. Bảng mới `progress` theo (bookId, sectionKey).
5. **Trang tổng quan:** tiến độ từng sách/mục, thẻ cần ôn hôm nay, streak ngày đọc.
6. **Sao lưu / nhập** toàn bộ dữ liệu (JSON, có thể kèm PDF) để chuyển máy.
7. **Đưa lên GitHub Pages** — *hỏi người dùng trước*: GitHub Pages miễn phí cần repo **public** (code không chứa key hay sách nên an toàn). Dùng `gh repo create med-reader --public --source . --push` + GitHub Actions deploy `dist`. Link dự kiến: `https://tony211102.github.io/med-reader/`. Sau khi deploy: người dùng phải dán lại key & tải lại sách trên link mới (IndexedDB theo từng địa chỉ web).

## 9. Quy ước làm việc với người dùng
- Trả lời tiếng Việt, ngắn gọn, giải thích như cho người mới.
- Mỗi lần chỉ làm 1 nhóm tính năng; chạy thử trong trình duyệt trước khi báo xong; commit sau mỗi bước (message tiếng Việt, kèm dòng Co-Authored-By).
- Không tự nhập key/mật khẩu; không commit `samples/` hay PDF.
- Khi test có dùng dữ liệu thật của người dùng (IndexedDB), xoá dữ liệu test sau khi xong.
