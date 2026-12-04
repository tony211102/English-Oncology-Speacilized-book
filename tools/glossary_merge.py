#!/usr/bin/env python3
"""Gộp từ điển Claude soạn vào file tổng mà app MedReader tự nạp.

Dùng:  python3 -I tools/glossary_merge.py <pdf> <tu_moi.json> [--pages 6,7,8]
- tu_moi.json: {"terms": [ {page, term, sentence, meaningVi, ...}, ... ]}
- Kiểm tra "sentence" có đúng nguyên văn trong trang đó (so chữ thường, bỏ dấu câu); sai thì bỏ.
- Bỏ mục trùng (cùng trang + cùng từ).
- Ghi file tổng samples/glossaries/auto/<tên PDF>.json (+ updatedAt) và chép ra ~/Downloads/medreader-tu-dien-<tên PDF>.json.
- --pages: các trang đã làm xong hôm nay → cập nhật state.json (nextPage).
"""
import json, os, re, shutil, subprocess, sys, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AUTO = os.path.join(ROOT, 'samples', 'glossaries', 'auto')
norm = lambda s: re.sub(r'[^a-z0-9]+', ' ', s.lower()).strip()

def page_text(pdf, p):
    out = subprocess.run(['pdftotext', '-f', str(p), '-l', str(p), pdf, '-'], capture_output=True, text=True).stdout
    return norm(out.replace('-\n', ''))  + ' ' + norm(out)

def main():
    pdf, new_path = sys.argv[1], sys.argv[2]
    pages_done = []
    if '--pages' in sys.argv:
        pages_done = [int(x) for x in sys.argv[sys.argv.index('--pages') + 1].split(',') if x]
    os.makedirs(AUTO, exist_ok=True)
    name = os.path.basename(pdf)
    total_path = os.path.join(AUTO, name + '.json')
    total = json.load(open(total_path)) if os.path.exists(total_path) else {'format': 'medreader-glossary/1', 'fileName': name, 'terms': []}
    have = {(t['page'], t['term'].lower()) for t in total['terms']}
    cache, added, skipped = {}, 0, []
    for t in json.load(open(new_path)).get('terms', []):
        p, term = t.get('page'), (t.get('term') or '').strip()
        if not p or not term or not t.get('meaningVi'):
            skipped.append(f'{p}:{term} (thiếu trường)'); continue
        if (p, term.lower()) in have:
            skipped.append(f'{p}:{term} (trùng)'); continue
        if p not in cache: cache[p] = page_text(pdf, p)
        if not norm(t.get('sentence', '')) or norm(t['sentence']) not in cache[p]:
            skipped.append(f'{p}:{term} (câu không khớp sách)'); continue
        t.setdefault('source', 'Claude soạn sẵn (lịch hằng ngày)')
        total['terms'].append(t); have.add((p, term.lower())); added += 1
    total['terms'].sort(key=lambda t: (t['page'], t['term'].lower()))
    total['updatedAt'] = int(time.time() * 1000)
    json.dump(total, open(total_path, 'w'), ensure_ascii=False, indent=1)
    dl = os.path.expanduser('~/Downloads/medreader-tu-dien-' + os.path.splitext(name)[0].replace(' ', '-') + '.json')
    shutil.copy(total_path, dl)
    st_path = os.path.join(AUTO, 'state.json')
    st = json.load(open(st_path)) if os.path.exists(st_path) else {}
    if pages_done:
        st['nextPage'] = max(pages_done) + 1
        st.setdefault('history', []).append({'date': time.strftime('%Y-%m-%d'), 'pages': pages_done, 'added': added})
        json.dump(st, open(st_path, 'w'), ensure_ascii=False, indent=1)
    print(json.dumps({'added': added, 'skipped': skipped, 'totalTerms': len(total['terms']), 'nextPage': st.get('nextPage')}, ensure_ascii=False))

if __name__ == '__main__':
    main()
