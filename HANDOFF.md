# MedReader — Bàn giao đầy đủ cho phiên làm việc mới

> Cập nhật: 2026-12-03 (cuối phiên 1). Đọc toàn bộ file này trước khi làm gì.
> Người dùng là **bác sĩ nội trú Ung thư, lần đầu làm web app** → trả lời **tiếng Việt**, giải thích từng bước như cho người mới, không giả định kiến thức lập trình. **Hỏi trước** khi làm việc có ảnh hưởng ra ngoài (tạo repo GitHub, đưa lên mạng, việc tốn tiền).

---

## 0. Cách bắt đầu phiên mới (dành cho Claude)
1. Đọc file này. Chạy `cd ~/Projects/med-reader && git log --oneline` để xem lịch sử.
2. Mở app để kiểm tra: dùng `preview_start` với cấu hình `med-reader` (file `.claude/launch.json` nằm ở thư mục làm việc OneDrive của người dùng: `/Users/tony/Library/CloudStorage/OneDrive-Personal/MY MAC/Nội trú Ung Thư/AI/ClaudeAI/.claude/launch.json`, chạy `npm --prefix /Users/tony/Projects/med-reader run dev -- --port 5173 --strictPort`). Nếu file đó mất, tạo lại đúng như trên.
3. Dữ liệu của người dùng (sách, key, flashcard, ghi chú) nằm trong **IndexedDB của khung trình duyệt Claude** tại `http://localhost:5173` (DB tên `med-reader`). Đừng xoá. Khi test, tạo dữ liệu thử rồi **xoá ngay sau khi test**.
4. Hỏi người dùng muốn làm gì tiếp (xem mục 9), hoặc làm theo thứ tự đề xuất.

---

## 1. Mục tiêu sản phẩm
Web app cá nhân để **đọc sách y khoa tiếng Anh (PDF có chữ)** ngay trên trình duyệt:
- Bấm 1 từ / bôi đen cụm từ → sidebar giải thích **song ngữ Việt + Anh**: nghĩa ngắn, IPA, nghĩa **theo ngữ cảnh câu**, dịch câu, phát âm 🔊; **từ viết tắt** hiện dạng đầy đủ EN + VI.
- Lưu từ vào **flashcard**, ôn theo **FSRS**.
- **Quiz tiếng Anh** cuối mỗi mục (hoặc mỗi 1–2 trang) kiểm tra hiểu + vận dụng.
- **Tiến độ 4 mức**: đã vận dụng / hiểu / chưa hiểu / cần đọc lại.
- **Highlight nhiều màu + ghi chú theo mục**.
- Triển khai **web tĩnh, có link là vào được** (GitHub Pages).

## 2. Quyết định đã chốt (không hỏi lại)
| Chủ đề | Quyết định |
|---|---|
| Loại PDF | PDF có chữ (không cần OCR) |
| Triển khai | Web tĩnh GitHub Pages. GitHub: `tony211102`, đã `gh auth login` (HTTPS) trên máy |
| Lưu dữ liệu | IndexedDB trong trình duyệt (Dexie). Không server. Sách không rời máy (bản quyền) |
| AI | Gọi API thẳng từ trình duyệt; key người dùng tự dán trong ⚙︎ Cài đặt, lưu IndexedDB, **không** nằm trong code. 3 nguồn: **Gemini, OpenRouter, OpenAI** – thứ tự & bật/tắt chỉnh được |
| Giải thích | Việt + Anh; nghĩa ngắn + chi tiết theo ngữ cảnh câu |
| Viết tắt | Hiện "Viết tắt của": PTC = Papillary Thyroid Cancer = ung thư tuyến giáp thể nhú |
| Highlight | Bôi đen → thanh công cụ 5 màu sáng (vàng, xanh lá, xanh dương, hồng, cam) + 📝 Ghi chú + 🔍 Tra nghĩa |
| Rê chuột | Chỉ tô vàng **đúng 1 từ** (không tô cả dòng) |
| Tính năng sẽ làm | Flashcard FSRS + xuất Anki, quiz có giải thích + số trang, tiến độ 4 mức, trang tổng quan (thẻ cần ôn, streak), sao lưu/nhập |

## 3. Vị trí, chạy, build
- Code: `~/Projects/med-reader` (cố ý **ngoài OneDrive** vì node_modules). Git local nhánh `main`, **chưa có remote, chưa push**. Commit message tiếng Việt + dòng `Co-Authored-By`.
- Sách mẫu: `samples/Abeloff's Clinical Oncology_1432-1476.pdf` (chương 68 Cancer of the Endocrine System, 45 trang, 2 cột, **không có outline**). `samples/` và `*.pdf` trong `.gitignore` — **không bao giờ commit**.
- `npm run dev` (cổng 5173) · `npm run build` (tsc + vite) · `vite.config.ts` có `base: './'` cho GitHub Pages.
- Máy: macOS Apple Silicon, Node v26, Homebrew, Git, `gh` 2.106.
- **Mẹo test**: Vite phục vụ được `/samples/<file>.pdf` → fetch rồi gán vào `<input type=file>` để nạp sách. Để bấm giả lập 1 từ: `span.scrollIntoView({block:'center'})` trước, rồi dispatch `mouseup` tại toạ độ của từ (nếu từ ngoài màn hình thì `caretPositionFromPoint` trả null). Dynamic `import('/src/lib/...')` trong trang dùng được sau khi reload (trước reload có thể lấy module cũ do HMR).

## 4. Công nghệ
React 19 + TypeScript + Vite 8 · `pdfjs-dist` 6 (canvas + `TextLayer`) · Dexie 4 + `dexie-react-hooks` · `ts-fsrs` 6 (đã cài, chưa dùng) · Web Speech API (TTS) · CSS Custom Highlight API (`::highlight(hover-word)`). Hash routing tự viết trong `App.tsx`. **Không** StrictMode (tránh mở PDF 2 lần).

## 5. Cấu trúc code (≈2.500 dòng)
| File | Vai trò |
|---|---|
| `src/App.tsx` | Route: `#/` thư viện, `#/read/:id`, `#/cards`, `#/settings`; banner khi chưa có key nào |
| `src/lib/db.ts` | (v3: bảng `progress` key=`${bookId}|${unitKey}`, index bookId; kiểu `Progress`, `QuizAttempt`, `QuizQuestion`, `ProgressLevel`) |
| ↳ | Dexie DB `med-reader`. v1: `books`, `lookups` (cache tra từ), `cards` (có trường `fsrs`), `settings`. v2: `annotations` (highlight + ghi chú). Kiểu `Explanation` (có `isAbbreviation`, `abbrFullEn/Vi`, `source`), `HIGHLIGHT_COLORS`, `Rect` (toạ độ tỉ lệ 0–1) |
| `src/lib/gemini.ts` | **Bộ điều phối AI** + Gemini. `generateJson` chạy nguồn theo `providerSlots` kiểu **hedge**: nguồn 1 chạy trước, sau `HEDGE_MS`=4 s chưa xong (hoặc lỗi ngay) thì gọi thêm nguồn kế, lấy kết quả về trước; `geminiJson` (retry, model dự phòng flash→flash-lite, sticky model 10 phút, `thinkingLevel:'minimal'` tự bỏ nếu 400, timeout 15/25s; chế độ `quick` 10s khi còn nguồn dự phòng). `explainTerm` (cache key `v2|term||sentence`, kèm passage + chỗ định nghĩa viết tắt), `askAboutPassage`. `getProviderSlots`, `PROVIDER_LABEL` |
| `src/lib/openai.ts` | Nguồn **OpenAI-compatible**: `PROVIDERS.openai` & `PROVIDERS.openrouter`. `compatJson` (OpenRouter: model chọn + 2 model miễn phí dự phòng khi 429/5xx/timeout 12s), `compatOnce` (json_schema strict, tự bỏ schema/reasoning nếu 400, **luôn gỡ khung ```json**). `listOpenAIModels`, `listRouterModels` (kiểm tra key qua `/key`, đánh dấu free/structured), `pickDefaultRouter`, `rankRouter` |
| `src/lib/textContext.ts` | Ghép span text layer → chuỗi; tách câu (xử lý •, e.g., et al.); `wordBoundsAt` (kiểm tra con trỏ thật sự nằm trên chữ), `pickWordAt`, `pickSelection`, `selectionRects` (gộp theo dòng) |
| `src/lib/abbr.ts` | Tìm "… (PTC)" trên toàn PDF làm gợi ý định nghĩa viết tắt |
| `src/lib/pdf.ts`, `src/lib/tts.ts` | Worker pdf.js + `openPdf`; `speak(text, rate)` |
| `src/components/Library.tsx` | Kéo-thả PDF, cảnh báo PDF scan, danh sách sách + tiến độ, đổi tên, xoá (kèm cards + annotations) |
| `src/components/Reader.tsx` | Cuộn liên tục, lazy render, zoom, nhớ trang, tên mục hiện tại; rê chuột tô 1 từ; bấm → tra; bôi đen → thanh màu; nút 📝 Ghi chú; `jumpTo` (cuộn + nhấp nháy highlight) |
| `src/components/PageView.tsx` | Canvas + lớp highlight (`mix-blend-mode: multiply`) + text layer + gạch chân từ đã lưu + ghim 📝 |
| `src/components/LookupPanel.tsx` | Sidebar tra từ: "Viết tắt của", nghĩa VI/EN, ngữ cảnh, câu gốc + dịch, "Nguồn: …", hỏi thêm, lưu/bỏ flashcard, trạng thái "đang chuyển nguồn…" |
| `src/components/NotesPanel.tsx` | `loadSections` (outline PDF; không có thì `detectHeadings`: dòng chỉ 1 font hiếm, ≥ cỡ thân bài, bỏ header lặp, `posKey` = trang→cột→độ cao). Ghi chú nhóm theo mục, tự lưu khi gõ, đổi màu, lọc, ghi chú tự do, xuất Markdown |
| `src/components/Settings.tsx` | `ProviderOrder` (thứ tự + bật/tắt nguồn) + 3 `ProviderBox` (Gemini / OpenRouter có lọc "chỉ model miễn phí" / OpenAI) |
| `src/lib/srs.ts` | FSRS (`ts-fsrs` classic API `fsrs().next/repeat`, retention 0.9, fuzz): `dueCards`, `countDueToday`, `previewIntervals`, `gradeCard`, `cardsToAnkiTsv` (#separator:tab, #html:true, #tags column:3), `downloadText` |
| `src/components/CardsList.tsx` | Danh sách flashcard + trạng thái/hạn từng thẻ, ô "thẻ cần ôn hôm nay", nút Ôn ngay, ⤓ Xuất Anki |
| `src/lib/quiz.ts` | (phiên 3b) `generateQuestions` soạn ÍT câu/lần (mặc định 2, loại theo `nextKinds`), chỉ gửi 1 đoạn ~5.000 ký tự xoay vòng (`unitChunks`), tránh lặp câu cũ; `autoFill` chạy nền 8 s sau khi mở sách cho các chặng đã đọc còn < `TARGET_PER_UNIT`=5 câu, dừng khi hết hạn mức ngày hoặc nguồn lỗi. Phần cũ: | **Chặng đọc** `buildUnits` (~2 trang; mục lớn = tiêu đề VIẾT HOA hoặc outline level ≤1 luôn mở chặng mới; bỏ từ trang REFERENCES trở đi), `unitOf`, `setLevel`, 4 mức `LEVELS` (reread / unclear / understood / applied), `suggestLevel` (≥80% + đúng câu lâm sàng → Vận dụng; ≥60% Hiểu; ≥40% Chưa hiểu rõ; còn lại Đọc lại), `generateQuiz` (chữ các trang kèm nhãn [Page N], tối đa 16k ký tự → 4–5 câu MCQ tiếng Anh: recall + 1 understanding + 1 clinical, giải thích VI/EN, trích dẫn, số trang; gọi `generateJson(..., {slow:true})`) |
| `src/components/QuizPanel.tsx` | (phiên 3b) Quiz lấy câu từ **ngân hàng câu hỏi** (`db.questions`, v4, index `[bookId+unitKey]`): mỗi lượt `pickForRound` tối đa 5 câu (ưu tiên câu chưa làm/hay sai, luôn kèm 1 câu lâm sàng), ghi `seen/correct` từng câu; gợi ý mức chỉ khi lượt ≥ 3 câu. Nút ＋ Soạn thêm 2 câu (`growUnit`). Hộp "Tự soạn dần" (bật/tắt, hạn mức câu/ngày – settings `quizAutoGen`, `quizDailyLimit`, `quizGenDaily`). Nút ⤓ xuất / ⤒ nhập ngân hàng JSON (`exportBank`/`importBank`, xếp chặng theo `unitKey` hoặc số trang, bỏ trùng) |
| `src/lib/glossary.ts`, `src/components/GlossaryPanel.tsx` | (phiên 5) **Từ tra sẵn**: bảng `glossary` (DB **v6**, khoá `${bookId}|${page}|${termLower}`, index `[bookId+page]`, `[bookId+termLower]`). LookupPanel gọi `findPrefetched` TRƯỚC AI: ưu tiên cùng trang+cùng câu → cùng trang → cùng câu → trang gần nhất; bấm 1 chữ trong cụm đã tra cùng câu cũng khớp. Nếu khác câu: hiện cảnh báo vàng, ẩn bản dịch câu, nút "Tra lại theo đúng câu này" (gọi AI). Tra trực tiếp thành công → `addEntry` (ghi đè). `autoPrefetch` chạy nền 3 s sau khi mở sách: từ trang đang đọc tới hết chặng cuối, mỗi trang 1 request (`prefetchPage`, ≤6 từ, `slow`; thử 04/12: Gemini 503, gemma 429, nemotron >107 s → chưa ra kết quả), hạn mức `glossDailyPages` (mặc định 4 trang/ngày), bật/tắt `glossAuto`, trang đã làm lưu ở setting `glossDone|<bookId>`; AI KHÔNG ghi đè mục đã có (giữ bản Claude soạn). Nút ⚡ Tra sẵn trên thanh công cụ mở khung: hạn mức, các trang sắp đọc (xanh = đã tra), danh sách từ trang hiện tại, "Tra sẵn trang này", ⤓/⤒ JSON (`medreader-glossary/1`: `terms[]` = Explanation + `page` + `sentence` nguyên văn). File mẫu Claude soạn: `samples/glossaries/abeloff-ch68-p4-5.json` (18 từ, đã nhập vào máy người dùng) |
| `src/lib/activity.ts` | (phiên 4) Bảng `activity` (DB **v5**, khoá `day` YYYY-MM-DD): `logActivity('pages'|'reviews'|'quiz')` – gọi từ Reader (dừng ≥0,4 s ở trang khác; lần mở sách đầu không tính), `gradeCard` (srs.ts), `recordAnswers` (quiz.ts). `activeDays()` gộp thêm dấu vết cũ (ngày tạo thẻ/ghi chú, `fsrs.last_review`, `quizHistory.at`). `streakOf` → chuỗi hiện tại (hôm nay chưa học vẫn tính đến hôm qua), dài nhất |
| `src/components/Overview.tsx` | (phiên 4) Route `#/overview` (tab "Tổng quan"): 🔥 streak, thẻ cần ôn hôm nay + nút Ôn ngay, số trang/lượt ôn/câu quiz hôm nay, lưới 12 tuần, mỗi sách: thanh chồng 4 mức + "chưa đánh giá", danh sách chặng (bấm → `#/read/<id>/<trang>`). Dùng `Book.units` – Reader lưu danh sách chặng vào sách mỗi khi tính xong (sách chưa mở lần nào thì nhắc mở) |
| `src/lib/backup.ts`, `src/components/BackupBox.tsx` | (phiên 4) Sao lưu / khôi phục toàn bộ (ô trong Cài đặt). JSON `format: med-reader-backup`, v1, PDF base64 (tuỳ chọn, mặc định bật), **key mặc định KHÔNG kèm** (lọc `/key$/i`). Khôi phục = **thay toàn bộ** sau hộp xác nhận; file không kèm key thì giữ key đang có; sách không kèm PDF thì dùng lại PDF cùng tên + số trang đang có, nếu không có thì blob rỗng → Thư viện hiện "⚠ Thiếu file PDF – bấm để chọn lại file" (`attach` trong Library.tsx). Ngày FSRS được đổi lại thành `Date` khi khôi phục |
| `src/components/Review.tsx` | Route `#/review`: mặt trước = từ + câu gốc (tô vàng từ); mặt sau = IPA, viết tắt, nghĩa VI/EN, ngữ cảnh, câu dịch, tự đọc 🔊. 4 nút Quên/Khó/Nhớ/Dễ kèm khoảng cách lần ôn sau; phím Space/Enter lật (lật rồi = Nhớ), 1–4 chấm; thẻ hạn < 20 phút được đưa lại cuối hàng đợi trong buổi |

## 6. Trạng thái kiểm thử (2026-12-03)
**Đã test và chạy đúng trong trình duyệt:**
- Nạp PDF, đọc, zoom, nhớ trang, tên mục hiện tại.
- Rê chuột tô đúng 1 từ; bấm từ / bôi đen cụm từ; tách câu (cả gạch đầu dòng).
- Tra từ qua **Gemini** (≈5–9 s lúc quá tải), **viết tắt** (PTC → đủ EN/VI), **OpenRouter** (tự chuyển từ gemma-4-31b bị nghẽn sang nemotron-3-ultra, ≈25 s – chậm).
- Tự chuyển nguồn khi nguồn số 1 lỗi (OpenRouter lỗi → Gemini trả lời).
- Lưu/bỏ flashcard, gạch chân từ đã lưu, trang Flashcard.
- Highlight 5 màu, highlight + ghi chú, ghim 📝, nhóm theo mục, đổi màu, lọc, ghi chú tự do, xuất Markdown.
- (Phiên 2) Hedge: giả lập Gemini chậm 6 s → OpenRouter được gọi lúc 4 s, kết quả 4,5 s; Gemini lỗi 403 → gọi OpenRouter ngay.
- (Phiên 2) Ôn FSRS: lật thẻ, chấm 4 mức, thẻ Quên quay lại cuối hàng, lưu `fsrs` đúng; file Anki TSV đúng định dạng (chưa thử nhập vào Anki thật).
- (Phiên 3) Quiz: chia chặng sách mẫu ra 19 chặng hợp lý; lời nhắc "Vừa đọc xong … Làm quiz" hiện khi cuộn sang trang kế sau chặng chưa đánh giá, không hiện với chặng đã có mức; giao diện quiz, chấm điểm, gợi ý mức, chỉnh tay, không lưu trùng – test bằng **câu trả lời AI giả lập**. **Chưa tạo được quiz bằng AI thật**: lúc test Gemini 429 (hết lượt ngày), gemma-4 31b/26b 429, nemotron-3-ultra > 96 s → hết giờ.
- (Phiên 3) Lỗi mạng giữa chừng khi đang nhận nội dung OpenRouter giờ là lỗi tạm thời → thử model kế (trước đây dừng hẳn với "Kiểm tra mạng").
- (Phiên 3b) Ngân hàng câu hỏi: nhập JSON (6 câu, lần 2 bỏ trùng 6), quiz từ ngân hàng, chấm, tự soạn nền khởi chạy đúng. **Soạn bằng AI thật vẫn chưa được** hôm nay: Gemini 429/503, gemma 429, nemotron > 96 s kể cả với 2 câu + đoạn 5.000 ký tự.
- (Phiên 3b) Đã nhập vào sách mẫu 6 câu do Claude soạn cho chặng p4-5 (file `samples/question-banks/abeloff-ch68-p4-5.json`, không commit vì `samples/` bị ignore). Có thể nhờ Claude soạn tiếp các chặng khác theo cùng định dạng (xem `importBank`).
- (Phiên 3) Sửa lỗi cũ: timeout trước đây bị huỷ ngay khi có header → OpenRouter giữ kết nối có thể treo mãi. Giờ `callOnce`/`compatOnce` đọc hết body trong thời gian chờ.
- **OpenAI**: code xong, **chưa test thật** (người dùng chưa có key OpenAI – cần trả phí).

**Hạn chế đã biết:**
- `detectHeadings` đôi khi lẫn tên tác giả/tiêu đề bảng; ghi chú có thể rơi vào mục lân cận ở trang 2 cột.
- Câu gốc có thể dính số trích dẫn đầu câu (vd "3 This is a nearly threefold…").
- Khung trình duyệt Claude hẹp (~800px) nên sidebar hiện dạng bottom-sheet; giao diện màn hình rộng chưa kiểm kỹ.
- Bundle ~800 kB (cảnh báo chunk size) – chưa cần xử lý.
- Dữ liệu chỉ nằm trong 1 trình duyệt/1 địa chỉ web → cần sao lưu/nhập.

## 7. Tình trạng các nguồn AI của người dùng
| Nguồn | Trạng thái | Ghi chú |
|---|---|---|
| Gemini | Có key, **gói miễn phí** (người dùng có gói Gemini Plus nhưng gói đó **không** áp dụng cho API key). Model lưu: `gemini-3.8-flash` | Các bản flash hay 503 (quá tải); flash-lite thường còn chạy; có lúc 429. `thinkingLevel:'minimal'` OK; `thinkingBudget:0` → 400. `gemini-2.5-flash` → 404 |
| OpenRouter | Có key, giới hạn credit $1 (chỉ dùng model `:free`). Model lưu: `google/gemma-4-31b-it:free` | Gemma :free chạy trên Google AI Studio → cũng hay bị nghẽn (429 upstream). `gemma-4-26b-a4b-it:free` nhanh (~1 s) lúc test; nemotron chậm (10–20 s); flint/toolcall không dùng được |
| OpenAI | Chưa có key | ChatGPT Plus không áp dụng cho API; cần nạp tiền ở platform.openai.com |

Thứ tự mặc định: Gemini → OpenRouter → OpenAI (setting `providerSlots` chưa lưu = mặc định).
**Đã khuyên người dùng:** bật billing cho Gemini key (nhanh & ổn định nhất), hoặc nạp một ít vào OpenRouter để tăng hạn mức model miễn phí; luôn đặt giới hạn chi tiêu. Không tự thao tác thanh toán.

## 8. Quy ước làm việc
- Tiếng Việt, ngắn gọn, thân thiện với người mới. Mỗi lần 1 nhóm tính năng → chạy thử trong trình duyệt → commit.
- Không tự nhập key/mật khẩu, không yêu cầu người dùng gửi key qua chat. Không commit `samples/` hay PDF.
- Không đoán tên model AI – lấy từ API liệt kê model.
- Ưu tiên dùng biểu đồ/hình gốc khi liên quan nội dung y khoa (sở thích chung của người dùng).

## 9. Việc tiếp theo (thứ tự đề xuất)
1. **Hỏi góp ý** về các tính năng hiện có (highlight, ghi chú, viết tắt, nguồn AI) → sửa trước.
2. **Tăng tốc tra từ** – ✅ đã làm hedge (phiên 2). Còn lại:
   - "Tra trước" (chưa làm – tốn lượt gọi AI mỗi trang, nên làm dạng tuỳ chọn bật/tắt trong Cài đặt): mở trang → 1 request giải thích thuật ngữ/viết tắt chính → cache.
   - Cân nhắc đổi model OpenRouter mặc định sang `gemma-4-26b-a4b-it:free` nếu vẫn nhanh.
3. **Giai đoạn 2 – Flashcard FSRS** – ✅ xong (phiên 2). Nhờ người dùng thử nhập file Anki thật.
4. **Giai đoạn 3 – Quiz + tiến độ** – ✅ code xong (phiên 3), cần thử với AI thật khi nguồn hết nghẽn. Đã thử `openrouter/free` (phiên 3): nó chuyển sang flint-v1.1, suy nghĩ ~36 s cho 3 câu ngắn, JSON hỏng + sai chính tả thuật ngữ → **không dùng**. Quiz bằng nguồn miễn phí thường > 96 s (gemma 429, nemotron/router hết giờ) → cách chắc chắn nhất là Gemini trả phí. Ý tưởng còn lại: gọi OpenRouter dạng stream với timeout theo thời gian im lặng; tạo quiz trước ở nền khi hiện lời nhắc. Đặc tả gốc: khi đọc hết 1 mục (dùng `sections`) hoặc mỗi 2 trang → AI tạo 3–5 câu hỏi tiếng Anh (nhớ/hiểu + 1 tình huống lâm sàng) **chỉ từ đoạn vừa đọc**, có giải thích + số trang; kết quả gợi ý mức tiến độ, người dùng sửa tay được. Bảng mới `progress` (bookId, sectionKey, level, quizHistory).
5. **Trang tổng quan** – ✅ xong (phiên 4), xem `Overview.tsx`.
6. **Sao lưu / nhập** – ✅ xong (phiên 4), ô trong Cài đặt. Chưa thử: file sao lưu sách rất lớn (> 200 MB) có thể làm trình duyệt chậm/thiếu bộ nhớ.
7. **GitHub (phiên 4)** – ✅ ĐÃ DEPLOY: app chạy tại `https://tony211102.github.io/English-Oncology-Speacilized-book/` (người dùng đã chuyển repo sang **PUBLIC**, Pages source = GitHub Actions; mỗi lần push `main` là tự đăng lại). Đã kiểm tra: trang mở được, không lỗi console, pdf worker 200. Chưa làm: người dùng chuyển dữ liệu (sao lưu → khôi phục) và dán key ở link mới. Code ở `https://github.com/tony211102/English-Oncology-Speacilized-book` (remote `origin`, nhánh `main`). Ghi chú lúc còn private: Có `.github/workflows/deploy.yml` (build Node 22 → `actions/deploy-pages`). Lần chạy đầu: build ✓, deploy ✗ vì tài khoản Free không bật được Pages cho repo private (API 422). Muốn có link web: người dùng đổi repo sang Public (Settings → General → Danger Zone) rồi Settings → Pages → Source = GitHub Actions, chạy lại workflow → link `https://tony211102.github.io/English-Oncology-Speacilized-book/`. Hoặc mua GitHub Pro. Ghi chú cũ bên dưới:
7. **Đưa lên GitHub Pages** – *phải hỏi người dùng trước*: Pages miễn phí cần repo **public** (code không chứa key/sách nên an toàn). `gh repo create med-reader --public --source . --push` + GitHub Actions deploy `dist`. Link dự kiến `https://tony211102.github.io/med-reader/`. Sau deploy người dùng phải dán lại key & tải lại sách ở link mới (IndexedDB theo từng địa chỉ web) – hoặc làm mục 6 trước để chuyển dữ liệu.

## 10. Lịch sử commit
(phiên 5c) Người dùng HUỶ lịch hằng ngày (task đã bị xoá) → chọn cách "mỗi chương nhờ Claude soạn một lần". Đã soạn DeVita Part 1 (`/Users/tony/Library/CloudStorage/OneDrive-Personal/MY MAC/Nội trú Ung Thư/Sách/Devita Split/Devita Part 1.pdf`, 58 trang, Chương 1 Global Cancer Incidence and Mortality bắt đầu trang 2): trang 2–11, 68 từ → `samples/glossaries/auto/Devita Part 1.pdf.json` + `~/Downloads/medreader-tu-dien-Devita-Part-1.json`. `glossary_merge.py` giờ chép ra Downloads theo tên PDF (không ghi đè sách khác); `state.json` là của Abeloff – chạy cho sách khác thì KHÔNG truyền `--pages`. Lần sau: tiếp DeVita từ trang 12.
(phiên 5b) (1) **Tách Highlight / Ghi chú**: NotesPanel có prop `mode` ('highlights' = chỉ annotation có quote, lọc màu, nhận xét ngắn ẩn tới khi bấm "＋ Nhận xét"; 'notes' = chỉ ghi chú tự do, nút "＋ Ghi chú cho mục: <mục hiện tại>", nhóm theo mục). Thanh công cụ: 🖍 Highlight (n) + 📝 Ghi chú (n); thanh bôi đen: nút "💬 Nhận xét" (highlight + mở cột Highlight). (2) **Lịch Claude soạn từ điển**: scheduled task `medreader-tu-dien-hang-ngay` (6:30 sáng, Auto mode, file `~/.claude/scheduled-tasks/medreader-tu-dien-hang-ngay/SKILL.md`): đọc `samples/glossaries/auto/state.json` (nextPage, lastPage 33, pagesPerDay 3 – người dùng chốt lại 04/12) → pdftotext → JSON → `tools/glossary_merge.py` (kiểm câu khớp sách, bỏ trùng, gộp vào `samples/glossaries/auto/<tên PDF>.json` + `updatedAt`, chép `~/Downloads/medreader-tu-dien-tat-ca.json`, cập nhật state). App bản dev (`import.meta.env.DEV`) tự nạp file tổng khi mở sách (`syncFromDisk`, setting `glossSynced|<bookId>`); bản GitHub Pages phải nhập tay ⤒. Claude không được phép bấm "Run now" (classifier chặn) → đã tự làm trang 6 theo đúng quy trình: tổng 26 từ, nextPage 7.
(phiên 5) Từ tra sẵn (glossary). Người dùng than tra từ chậm/hay lỗi → tra trước & lưu vĩnh viễn. Claude soạn 18 từ trang 4–5 (đã kiểm tra câu gốc khớp chữ PDF), nhập vào IndexedDB localhost. Đã thử: bấm "indolent" hiện ngay (khớp câu), "penetrance" khớp cụm "incomplete penetrance", FNMTC ở trang khác → cảnh báo câu khác, "thyroid" → không có → gọi AI. Muốn thêm: "soạn từ điển trang X–Y" → pdftotext (không -layout) → JSON như file mẫu, kiểm tra câu bằng chuẩn hoá chữ thường/bỏ dấu câu.
(phiên 4) Tổng quan + streak + sao lưu/khôi phục. Thử nghiệm: streak/heatmap với dữ liệu giả (đã xoá), mở `#/read/1/8` đúng trang, ghi trang khi cuộn 8→10; sao lưu→khôi phục 3 kiểu (có PDF / không PDF dùng lại PDF cũ / không PDF + tên khác → thiếu PDF → chọn lại file OK); kiểm tra file không chứa key khi chưa tick. **Lần đầu AI thật soạn được câu**: autoFill nền dùng `nvidia/nemotron-3-ultra-550b-a55b:free` soạn 2 câu cho chặng p1-2 (có trích dẫn đúng; câu lâm sàng "nhân 2 cm Bethesda V → cắt toàn bộ tuyến giáp" còn bàn cãi so với ATA 2015). Dữ liệu người dùng giữ nguyên: `lastPage` 4, 8 câu hỏi (6 Claude soạn p4-5 + 2 AI p1-2).
(phiên 3) xem `git log` – Quiz + tiến độ, sửa timeout đọc body
(phiên 2) ce37550 Tra từ: hedge 4 s; ôn flashcard FSRS + xuất Anki
```
dc3eb91 OpenRouter: gỡ khung ```json, tự thử model miễn phí khác khi bị nghẽn
6815caf Thêm OpenRouter (model miễn phí) làm nguồn tra từ; sắp xếp thứ tự & bật/tắt từng nguồn AI
e2cb21f Thêm OpenAI làm nguồn tra từ dự phòng/ưu tiên, chọn thứ tự dùng AI, hiện nguồn trả lời
3215b6f Tăng tốc tra từ (suy nghĩ tối thiểu, nhớ model đang chạy được), thêm file bàn giao
edaf9e2 Highlight nhiều màu, bảng ghi chú theo mục, tô đúng 1 từ khi rê chuột, dịch từ viết tắt, tự đổi model khi Gemini quá tải
026c034 Giai đoạn 1: thư viện PDF, đọc sách, tra từ theo ngữ cảnh bằng Gemini, lưu flashcard
```
