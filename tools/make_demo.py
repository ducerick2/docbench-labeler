#!/usr/bin/env python3
"""Build a small demo data dir from SYNTHETIC pages (fictitious form, drawn with Pillow), to try the tool without real data.

    python3 tools/make_demo.py demo_data && python3 server.py --data demo_data

Page demo_001 is upright; demo_002 is the same form scanned upside down (orientation 180) to show how the tool
displays pages upright while labels stay in the raw image frame. The pseudo-labels contain typical mistakes to fix:
a wrong reading order, a merged header split into two cells, a missed block and a block flagged as uncertain.
"""
import json, os, sys
from PIL import Image, ImageDraw, ImageFont

FONTS = ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
         '/Library/Fonts/Arial Unicode.ttf', 'C:/Windows/Fonts/arial.ttf']


def font(sz):
    for f in FONTS:
        if os.path.exists(f): return ImageFont.truetype(f, sz)
    return ImageFont.load_default(sz)


W, H = 1240, 1754


def draw_page():
    im = Image.new('RGB', (W, H), 'white'); d = ImageDraw.Draw(im); blocks, words = [], []

    def text(x, y, s, sz=26, cls='text', block=True, hw=False):
        f = font(sz); ws = []; cx = x
        for w in s.split(' '):
            l, t, r, b = d.textbbox((cx, y), w, font=f)
            d.text((cx, y), w, font=f, fill=(20, 40, 120) if hw else 'black')
            ws.append({'quad': [l, t, r, t, r, b, l, b], 'text': w, 'hw': hw}); cx = r + f.getlength(' ')
        bb = [min(w['quad'][0] for w in ws), min(w['quad'][1] for w in ws), max(w['quad'][2] for w in ws), max(w['quad'][5] for w in ws)]
        if block: blocks.append({'cls': cls, 'bb': bb, 'content': s, 'words': ws})
        else: words.extend(ws)
        return bb

    text(80, 70, 'TRUNG TÂM ĐÀO TẠO MẪU', 24, 'header')
    text(820, 70, 'Mẫu số: 01/DEMO', 24, 'header')
    text(330, 190, 'PHIẾU ĐĂNG KÝ KHÓA HỌC', 44, 'title')
    text(100, 300, 'Họ và tên: Nguyễn Văn Mẫu', 28)
    text(100, 360, 'Ngày sinh: 01/01/2000    Điện thoại: 0900 000 000', 28)
    text(100, 420, 'Địa chỉ: Số 1 đường Thử Nghiệm, phường Ví Dụ', 28)
    # table with a merged header "Thời gian" over two columns
    x0, y0, cw, rh = 100, 520, [90, 430, 260, 260], 64
    xs = [x0]
    for c in cw: xs.append(xs[-1] + c)
    for r in range(5):        # "STT" and "Môn học" span two header rows; "Thời gian" spans two columns
        d.line([(xs[2] if r == 1 else x0, y0 + r * rh), (xs[-1], y0 + r * rh)], fill='black', width=2)
    for i, x in enumerate(xs): d.line([(x, y0 + rh if i == 3 else y0), (x, y0 + 4 * rh)], fill='black', width=2)
    cells = [(0.5, 0, 'STT'), (0.5, 1, 'Môn học'), (0, 2, 'Thời gian'), (1, 2, 'Bắt đầu'), (1, 3, 'Kết thúc'),
             (2, 0, '1'), (2, 1, 'Nhập môn dữ liệu'), (2, 2, '05/01'), (2, 3, '30/01'),
             (3, 0, '2'), (3, 1, 'Thực hành gán nhãn'), (3, 2, '02/02'), (3, 3, '27/02')]
    for r, c, s in cells: text(xs[c] + 12, y0 + r * rh + 16, s, 24, block=False)
    tb = [x0, y0, xs[-1], y0 + 4 * rh]
    html = ('<table>\n  <thead>\n    <tr>\n      <th>STT</th>\n      <th>Môn học</th>\n      <th>Thời gian</th>\n      <th></th>\n    </tr>\n'
            '    <tr>\n      <th></th>\n      <th></th>\n      <th>Bắt đầu</th>\n      <th>Kết thúc</th>\n    </tr>\n  </thead>\n  <tbody>\n'
            '    <tr>\n      <td>1</td>\n      <td>Nhập môn dữ liệu</td>\n      <td>05/01</td>\n      <td>30/01</td>\n    </tr>\n'
            '    <tr>\n      <td>2</td>\n      <td>Thực hành gán nhãn</td>\n      <td>02/02</td>\n      <td>27/02</td>\n    </tr>\n  </tbody>\n</table>')
    blocks.append({'cls': 'table', 'bb': tb, 'content': html, 'words': [w for w in words]}); words.clear()
    text(100, 900, 'Tôi cam đoan các thông tin trên là đúng sự thật.', 28)
    text(760, 990, 'Người đăng ký', 28)
    text(790, 1100, 'Mẫu', 40, block=False, hw=True)          # handwritten signature-like name: pseudo-labels MISS it
    text(1100, 1660, '1', 24, 'page_number')
    return im, blocks, words


def to_rec(blocks, words, rot180):
    def q(bb):
        x0, y0, x1, y1 = bb; P = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
        if rot180: P = [(W - x, H - y) for x, y in P]
        return [round(v, 5) for x, y in P for v in (x / W, y / H)]
    def wq(w):
        v = w['quad']; return q([v[0], v[1], v[2], v[5]])
    out = []
    for b in blocks:
        out.append({'cls': b['cls'], 'quad': q(b['bb']), 'content': b['content'], 'origin': 'teacher:greenocr_verified',
                    'content_origin': 'teacher:greenocr', 'pending': [], 'agree': 1.0,
                    'words': [{'quad': wq(w), 'hw': w['hw'], 'text': w['text']} for w in b['words']]})
    # typical pseudo-label mistakes
    out[1], out[2] = out[2], out[1]                     # title read before the "Mẫu số" header -> wrong order
    out[4]['pending'] = ['content']; out[4]['agree'] = 0.62
    return out, [{'quad': wq(w), 'hw': w['hw']} for w in words]


def main():
    D = sys.argv[1] if len(sys.argv) > 1 else 'demo_data'
    os.makedirs(f'{D}/images', exist_ok=True); os.makedirs(f'{D}/pages', exist_ok=True)
    im, blocks, words = draw_page(); ids = []
    for pid, rot in (('demo_001', False), ('demo_002', True)):
        img = im.rotate(180) if rot else im
        img.save(f'{D}/images/{pid}.jpg', quality=90)
        bl, ow = to_rec(blocks, words, rot)
        json.dump({'id': pid, 'image': f'images/{pid}.jpg', 'width': W, 'height': H, 'orientation': 180 if rot else 0,
                   'doc_type': 'demo/phieu_dang_ky', 'label_source': 'synthetic demo', 'blocks': bl, 'orphan_words': ow,
                   'ref': [{'cls': 'text', 'quad': bl[3]['quad'], 'content': bl[3]['content'], 'order': 0}] if not rot else None},
                  open(f'{D}/pages/{pid}.json', 'w'), ensure_ascii=False)
        ids.append(pid)
    json.dump({'title': 'Demo – gán nhãn benchmark', 'sets': {'demo': ids}, 'roots': ['images']}, open(f'{D}/index.json', 'w'), indent=1)
    print(f'demo data -> {D} ({len(ids)} pages)')


if __name__ == '__main__':
    main()
