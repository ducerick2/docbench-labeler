# docbench-labeler

Tool web để sửa nhãn tài liệu cho bộ benchmark OCR: block, lớp, thứ tự đọc, nội dung chữ và cấu trúc bảng.
Nhãn khởi đầu là nhãn giả do pipeline gán nhãn tự động sinh ra. Người gán chỉ việc kiểm và sửa.

- Bên trái là ảnh trang, luôn hiển thị đúng chiều đọc kể cả khi ảnh gốc bị xoay. Trên ảnh vẽ box và số thứ tự đọc của từng block.
- Bên phải có ba tab:
  - **Block**: danh sách block theo thứ tự đọc.
  - **Bảng**: sửa riêng bảng (sửa ô, gộp ô, tách ô, thêm/xóa hàng và cột, ô tiêu đề).
  - **Trang**: thông tin trang và ghi chú.
- Không cần cài thêm gì: backend chỉ dùng thư viện chuẩn của Python 3.8+, frontend là HTML/JS thuần, không cần build. Pillow là tùy chọn, chỉ dùng cho ảnh có cờ xoay EXIF.

## Chạy thử với dữ liệu demo

```bash
python3 tools/make_demo.py demo_data      # 2 trang tổng hợp, không phải dữ liệu thật
python3 server.py --data demo_data --port 8765
# mở http://127.0.0.1:8765/
```

Trang demo cố ý có sẵn vài lỗi điển hình của nhãn giả để thử sửa:

| Lỗi | Cần làm |
|---|---|
| Hai block bị đảo thứ tự đọc | đặt lại thứ tự |
| Ô "Thời gian" lẽ ra phải gộp nhưng đang bị tách | gộp ô |
| Chữ ký viết tay bị bỏ sót | vẽ thêm block |
| Một block đang bị đánh dấu "chưa chắc" | kiểm rồi bỏ cờ |

Trang thứ hai là chính trang đó nhưng bị quét ngược 180°.

Cần cho nhiều người dùng chung thì chạy `--host 0.0.0.0` trong mạng nội bộ. Tool không có đăng nhập, mỗi người tự nhập tên khi mở.

## Thao tác

| Việc | Cách làm |
|---|---|
| Chọn block | bấm vào box trên ảnh hoặc vào thẻ bên phải. Tab / Shift+Tab chuyển block |
| Sửa box | kéo góc (tròn, đánh số 1–4 theo hướng đọc: 1 = đầu dòng) hoặc cạnh (vuông). Kéo trong box đang chọn để dời cả box. Chế độ **▭ Chữ nhật** giữ box thẳng trục là hình chữ nhật; **◇ 4 góc tự do** (phím Q) hoặc giữ Shift khi kéo thì kéo riêng từng góc. Núm tròn xanh ngoài cạnh trên để xoay (Shift: bước 15°) |
| Sửa 8 toạ độ | ô **Khung 4 góc** trong thẻ block đang chọn: gõ x, y của từng góc (px theo ảnh đang hiển thị); nút Về chữ nhật bao, Đổi góc đầu (chữ xoay 90°/180°), Lật trái-phải |
| Vẽ block mới | phím **B**, kéo một khung. Block mới chèn ngay sau block đang chọn và lấy lớp vừa dùng gần nhất |
| Đặt thứ tự đọc | phím **O**, bấm lần lượt các block theo thứ tự đúng, rồi Enter. Block chưa bấm giữ thứ tự cũ và xếp sau |
| Đổi thứ tự từng block | kéo tay nắm ⠿ trên thẻ, hoặc Alt+↑ / Alt+↓ |
| Lớp, nội dung | chọn lớp ở ô chọn của thẻ và sửa chữ ngay trong thẻ. Lớp đánh dấu (stamp, signature, logo, barcode, qrcode) luôn có nội dung rỗng |
| Chưa chắc | bật cờ cho block chưa đọc chắc; trang vẫn lưu được |
| Bảng | chọn block `table`/`chart` → tab **Bảng**. Bấm ô để chọn, Shift+bấm để chọn vùng (vùng tự nới ra để chứa trọn các ô đã gộp). Bấm vào số hàng/cột để chọn cả hàng/cột. Bấm đúp để sửa chữ trong ô. Phím M gộp, S tách. Có thể sửa thẳng HTML |
| Lớp tham khảo | **Box chữ** (W): box từng chữ do detector tìm, chữ viết tay màu hồng. **Layout cũ** (R): layout người gán theo quy ước cũ, nếu có; nút "Dùng layout cũ" thay toàn bộ block bằng layout đó |
| Trạng thái trang | Chưa làm / Đang làm / Xong / Bỏ qua (ví dụ ảnh hỏng) |
| Lưu | tự lưu 4 giây sau mỗi thay đổi và khi chuyển trang; Ctrl+S để lưu ngay. Ctrl+Z / Ctrl+Shift+Z hoàn tác / làm lại |
| Chuyển trang | N / P, hoặc danh sách trang (L) có lọc theo trạng thái, block chưa chắc, trang có layout cũ |

Mỗi lần lưu đều lưu lại thành một bản trong `labels/.history/<trang>/`. Khi hai người cùng mở một trang, tool hiện cảnh báo. Nếu cả hai cùng lưu, người lưu sau được hỏi chọn tải bản mới hay ghi đè.

## Định dạng dữ liệu

```
<data>/index.json            {"title": "...", "sets": {"printed": ["bp00000", ...]}, "roots": ["/thư/mục/ảnh"]}
<data>/pages/<id>.json       nhãn giả + thông tin trang (tool chỉ đọc)
<data>/labels/<id>.json      nhãn đã sửa (tool ghi)
```

Server chỉ phục vụ ảnh nằm trong các thư mục liệt kê ở `roots`.

Một block trong `pages/*.json` và `labels/*.json`:

```json
{"cls": "table", "quad": [x0,y0,x1,y1,x2,y2,x3,y3], "content": "<table>...</table>",
 "pending": false, "origin": "human", "content_origin": "teacher:greenocr"}
```

- `quad` chuẩn hóa về 0..1 theo **ảnh gốc** (khung pixel mà PIL đọc, không áp cờ xoay EXIF).
- Bốn đỉnh theo thứ tự TL, TR, BR, BL tính theo hướng đọc. Với trang quét ngược, TL nằm ở góc dưới phải của ảnh.
- `orientation` của trang (0/90/180/270) là góc mà nội dung đã bị xoay theo chiều kim đồng hồ. Tool xoay ngược lại khi hiển thị.
- Thứ tự đọc chính là thứ tự của danh sách `blocks`.
- Bảng là HTML có `rowspan`/`colspan`. Các hàng đầu toàn ô `<th>` được ghi vào `<thead>`.
- Khi người gán sửa nội dung, box hay lớp, tool ghi `content_origin`, `origin`, `cls_origin` = `human`.

## Nhập nhãn giả từ pipeline

```bash
python3 tools/import_pipeline.py --data labeler_data --set printed \
    --shard /path/to/shards/bp000 --image-root /path/to/images --jsonl out/bench_v2.jsonl
```

Thư mục shard cần có:
- `pilot.tsv` gồm các cột `page`, `key` (đường dẫn ảnh tương đối với `--image-root`), `type` và `lro_label` (tùy chọn: layout người gán cũ, dạng `{"metadata": {"width", "height"}, "layouts": [{"class", "poly", "reading_order", "content"}]}`);
- `out/orient.json`;
- file JSONL kết quả của pipeline.

Trang nào pipeline không gán được thì vẫn được nhập, với danh sách block rỗng.

## Xuất nhãn

```bash
python3 tools/export_labels.py --data labeler_data --set printed --out printed_v2.jsonl --status done
```

- Mỗi block được gắn lại các box chữ của detector nằm trong nó (`words`).
- Chữ không thuộc block nào vào `orphan_words`.
- Trong tool cũng có link tải nhanh các trang **Xong** ở tab **Trang**.

## Kiểm thử

```bash
node tests/test_table.js     # bất biến của lưới bảng sau gộp/tách/thêm/xóa hàng cột
```

## Tham khảo

Cách tổ chức giao diện và thao tác dựa trên các tool sau:

- [Label Studio](https://labelstud.io/learning-center/how-to-build-a-labeling-tool-for-document-layout-and-reading-order-annotation/): giao diện layout và thứ tự đọc.
- [nw-page-editor](https://github.com/OCR-D/ocrd-website/wiki/Tools-for-Visualizing-%28intermediate%29-OCR-D-results): sửa ground truth PAGE-XML.
- [DocVisor](https://github.com/ihdia/docvisor): đối chiếu vùng chữ với ảnh.
- [PPOCRLabel](https://github.com/PaddlePaddle/PaddleOCR/blob/release/2.6/PPOCRLabel/README.md): nhãn bảng dạng HTML kiểu PubTabNet có rowspan/colspan.
- [REDIPS.table](https://github.com/dbunic/REDIPS_table) và [prosemirror-tables](https://github.com/kiejo/prosemirror-tables): cách gộp/tách ô và giữ lưới hợp lệ.
