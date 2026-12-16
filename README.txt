LEARNING BY AI — MẠNG XÃ HỘI GIÁO DỤC + TRỢ LÝ TẠO ĐỀ (có máy chủ, tài khoản, cơ sở dữ liệu)
==========================================================================================

1. CHẠY
-------
Cần Python 3.10 trở lên (không cần cài thêm thư viện nào).

  Windows:  nhấp đúp run.bat      (hoặc:  python -m server)

Trình duyệt tự mở trang đăng nhập, thường là http://localhost:5500 .
Nếu cổng 5500 bận hoặc bị Windows chặn, máy chủ tự thử cổng khác và in địa chỉ trong cửa sổ lệnh.

LẦN ĐẦU: trang đăng nhập hiện form "Thiết lập lần đầu" để tạo tài khoản QUẢN TRỊ VIÊN
(không có tài khoản mặc định, không có mật khẩu mặc định).

Biến môi trường (tuỳ chọn):
  LBAI_HOST=0.0.0.0     cho máy khác trong mạng LAN truy cập (mặc định chỉ máy này)
  LBAI_PORT=5500        cổng ưu tiên
  LBAI_DATA=D:\lbai     thư mục lưu dữ liệu. Mặc định: data/ cạnh mã nguồn; nếu mã nguồn nằm trong OneDrive thì
                        dùng %LOCALAPPDATA%\LearningByAI\data (tránh khóa/hỏng SQLite và tự đồng bộ dữ liệu học sinh lên đám mây)
  LBAI_COOKIE_SECURE=1  bật cờ Secure cho cookie khi chạy sau HTTPS

2. VAI TRÒ VÀ TÀI KHOẢN
-----------------------
  Quản trị viên : tạo tài khoản giáo viên (trang "Lớp & học sinh" → tab Giáo viên).
  Giáo viên     : tạo lớp; tạo tài khoản học sinh (từng em hoặc dán cả danh sách từ Excel);
                  tạo tài khoản phụ huynh liên kết với học sinh; cấp lại mật khẩu; vô hiệu hóa tài khoản.
  Học sinh      : đăng nhập, làm bài được giao, xem kết quả.
  Phụ huynh     : đăng nhập, chỉ xem kết quả của con mình.

Tên đăng nhập học sinh tạo tự động từ họ tên (Nguyễn Văn An → an.nv). Mật khẩu ngẫu nhiên 8 ký tự,
chỉ hiển thị MỘT lần lúc tạo (tải CSV hoặc in phiếu ngay). Lần đầu đăng nhập học sinh phải đổi mật khẩu.
Mật khẩu được băm bằng scrypt, không lưu dạng chữ thường.

3. QUY TRÌNH DẠY – GIAO – CHẤM
------------------------------
 1) AI Copilot → "Import đề mới (tự động)": chọn KHỐI, tải PDF/ảnh/TXT (đề + đáp án trong cùng file, hoặc file đáp án riêng
    đặt tên có chữ "đáp án"). Hệ thống tự cắt câu, tự phân dạng, tự đọc đáp án; trang scan được đọc bằng OCR cài sẵn
    (public/vendor/tesseract, chạy trên máy, không cần Internet). Nút "Cắt câu hỏi từ PDF / ảnh" dùng khi cần cắt tay.
    (mỗi giáo viên một kho riêng, lưu trên máy chủ).
    Câu hỏi được tách theo dạng: trắc nghiệm, đúng/sai (4 ý a-d), trả lời ngắn, tự luận; kèm ảnh cắt từ PDF.
 2) Gắn nhãn Môn · Khối · Chuyên đề; tick chọn NHIỀU chuyên đề; nhập số mã đề (1–30) và số câu mỗi dạng → Generate.
    LỜI GIẢI CHI TIẾT từng câu được đọc kèm khi import: viết ngay sau câu ("Lời giải: ..."), ở phần
    "HƯỚNG DẪN GIẢI" cuối đề, hoặc trong file lời giải riêng tải lên cùng lúc. Với PDF/ảnh, lời giải được cắt
    thành ảnh (giữ nguyên công thức, hình vẽ). Xem/sửa/gõ thêm lời giải trong "Quản lý & sửa đáp án" → 📘 Lời giải.
 3) Giao cho lớp (hạn nộp, thời gian làm, số lần làm) → học sinh làm online, MÁY CHỦ chấm điểm
    (học sinh không bao giờ nhận được đáp án trước khi nộp). Giáo viên xem kết quả tại "Lớp & học sinh".
    Cách phân mã đề: xen kẽ · ngẫu nhiên (chia đều số học sinh cho các mã) · học sinh tự chọn ·
    CHỈ ĐỊNH (chọn mã đề hoặc "không giao" cho từng học sinh). Sau khi giao vẫn đổi được ở
    "Bài đã giao → 🔀 Mã đề" (giao thêm, bỏ giao em chưa làm; em đang làm dở giữ mã đề của lượt đang làm).
    Học sinh xem đáp án & lời giải: ngay sau khi nộp · sau khi hết hạn nộp/đóng bài · không cho xem.
    Học sinh vào "Bài của tôi → 📖 Xem lại bài": từng câu đúng/sai, mình chọn gì, đáp án đúng, lời giải chi tiết.
 4) Hoặc IN nhiều mã đề cùng lúc, cuối mỗi đề có PHIẾU TRẢ LỜI; chụp ảnh phiếu học sinh đã tô →
    "Chấm bài bằng ảnh phiếu" tự nhận mã đề, đọc đáp án và chấm điểm (xuất CSV).
    Chụp đủ 4 ô vuông đen ở góc phiếu, đủ sáng; dùng bút đen tô kín ô.
 5) Bảng tin: đăng bài, tài liệu (đính kèm file), thích, bình luận, lưu, theo dõi giáo viên.
 6) TỰ LUYỆN TẬP: giáo viên vào "Lớp & học sinh" → chọn lớp → "📚 Luyện tập tự do" → tick các chuyên đề trong ngân hàng
    được phép luyện tập (chỉ tính câu đã có đáp án). Học sinh của lớp vào "Bài của tôi" → tab "🎯 Tự luyện tập":
    chọn chuyên đề, số câu từng dạng, thời gian → hệ thống bốc câu ngẫu nhiên tạo đề; nộp bài là có điểm, đáp án và lời giải ngay.
    Kết quả lưu ở máy chủ: học sinh xem lại lịch sử; giáo viên xem số lần/điểm TB trong bảng học sinh và mở từng bài;
    phụ huynh thấy thống kê tự luyện tập của con.
 7) ĐIỂM CỘNG TỰ LUYỆN TẬP: "Lớp & học sinh" → tab "⭐ Điểm cộng" → chọn lớp, đặt số điểm cộng cho mỗi câu làm đúng
    theo dạng câu (mặc định: trắc nghiệm 10, đúng/sai 40, trả lời ngắn 50; đặt 0 để không cộng). Học sinh được cộng dồn
    khi nộp bài tự luyện tập. Câu đúng/sai phải đúng cả 4 ý; mỗi câu hỏi chỉ được cộng lần đầu làm đúng trong tháng.
    Điểm tính theo tháng (giờ Việt Nam), ngày 1 hằng tháng tự về 0; các tháng trước vẫn chọn xem lại được.
    Bảng điểm cộng xếp hạng cả lớp, xem chi tiết từng học sinh, tải CSV. Học sinh thấy điểm cộng tháng này và hạng trong lớp
    ở tab "🎯 Tự luyện tập". Đổi mức điểm chỉ áp dụng cho các lần nộp bài sau.
 8) ĐIỂM DANH & HỌC PHÍ: "Lớp & học sinh" → tab "📋 Điểm danh".
    - "🗓 Lịch học các lớp": tick các thứ lớp có buổi học, ghi giờ học, học phí mỗi buổi và ngày bắt đầu áp dụng.
      Đổi lịch/học phí chỉ tính từ ngày áp dụng, các ngày trước giữ theo lịch cũ.
    - "✅ Điểm danh": hiện mọi học sinh của các lớp mình phụ trách theo ngày (mặc định hôm nay). Em có lịch hôm nay được
      tự tick "Đi học"; em nào nghỉ thì tick "Nghỉ" và ghi lý do. Em không có lịch đến học bù thì tick "Đi học".
      Lọc theo lớp để dùng nút "Lớp không học hôm nay" (nghỉ lễ, cô bận) hoặc "Trả về theo lịch". Thay đổi lưu ngay.
    - "📊 Thống kê tháng · học phí": lưới từng ngày trong tháng, số buổi có lịch / đi học / nghỉ và thành tiền
      (số buổi đi học × học phí mỗi buổi). Chỉ tính tới hôm nay. Tải CSV hoặc in bảng học phí có cột ký nhận.

MẠNG NỘI BỘ (WIFI/LAN, không cần Internet): chạy run-lan.bat trên máy chủ, máy khác mở địa chỉ IP được in ra.
MÃ QR ĐĂNG NHẬP: khi chạy run-lan.bat, trang "Lớp & học sinh" của quản trị viên hiện mã QR chứa địa chỉ đăng nhập
(mã tạo ngay trên máy, không cần Internet). Mọi người cùng mạng wifi mở camera quét là vào trang đăng nhập;
có nút phóng to để chiếu và nút in. Phiếu tài khoản in cho học sinh cũng kèm mã QR này.
Mọi kết quả (bài được giao, bài tự luyện tập) đều gửi về máy chủ nên giáo viên thấy ngay trên trang quản lý.
Nếu mất kết nối đúng lúc nộp bài, bài làm vẫn được giữ trên máy học sinh và có thể bấm nộp lại.

4. CẤU TRÚC DỰ ÁN
-----------------
  server/        máy chủ Python (app.py: API + file tĩnh · db.py: CSDL SQLite · security.py · grading.py)
  public/        giao diện (HTML/CSS/JS) — chỉ thư mục này được phục vụ ra ngoài
  data/          CSDL + file upload (tạo khi chạy; ĐÃ loại khỏi Git). SAO LƯU thư mục dữ liệu định kỳ.
                 Đường dẫn thực tế được in ra trong cửa sổ lệnh khi khởi động.
  tests/         test_api.py: kiểm thử API:  python -m unittest discover -s tests -v
                 e2e.js: kiểm thử trên trình duyệt thật (cần Node + Chrome):  node tests/e2e.js
  legacy_prototype/  giao diện prototype cũ (chạy bằng localStorage), giữ lại để tham khảo

5. BẢO MẬT & DỮ LIỆU CÁ NHÂN
----------------------------
  - Phiên đăng nhập bằng cookie HttpOnly + SameSite=Lax; chống CSRF (header X-Requested-With + kiểm tra Origin).
  - Khóa tạm khi đăng nhập sai nhiều lần; nhật ký thao tác nhạy cảm (đăng nhập, tạo/xóa tài khoản, đặt lại mật khẩu).
  - Phân quyền theo vai trò ở MÁY CHỦ: giáo viên chỉ thấy lớp/học sinh/ngân hàng của mình;
    học sinh chỉ thấy bài được giao cho mình; phụ huynh chỉ thấy con mình.
  - File tải lên giới hạn loại và dung lượng; loại MIME do máy chủ quyết định.
  - Điểm số và bài làm của học sinh không xuất hiện trên bảng tin.
  - Khi đưa ra Internet: BẮT BUỘC chạy sau HTTPS (nginx/Caddy...) và đặt LBAI_COOKIE_SECURE=1.
    Dữ liệu học sinh là dữ liệu cá nhân (Luật 91/2025/QH15, NĐ 356/2025/NĐ-CP): chỉ dùng đúng mục đích
    giáo dục đã thông báo, giới hạn người truy cập, sao lưu và xóa khi hết mục đích.

6. GHI CHÚ
----------
  - PDF được đọc bằng pdf.js và OCR (Tesseract.js) cài sẵn ở public/vendor, chạy ngay trên trình duyệt — không cần Internet.
  - Câu tự luận không chấm tự động.
  - Các file cũ (ai.py, setup_project.py, xuly.py, Learning_by_AI_FINAL/) là công cụ/bản prototype cũ, không dùng nữa.

7. ĐƯA LÊN MẠNG / CHẠY THỬ TRÊN RENDER
--------------------------------------
Biến môi trường dành cho chạy sau proxy / đám mây:
  PORT                  cổng do nền tảng cấp (Render, Railway...) — có PORT thì tự nghe ở 0.0.0.0 và chỉ dùng cổng đó
  LBAI_TRUST_PROXY=1    đứng sau proxy tin cậy: lấy IP thật từ X-Forwarded-For (khóa đăng nhập sai đúng người, không khóa chung cả lớp)
  LBAI_PROXY_HOPS=1     số lớp proxy (lấy địa chỉ thứ N từ bên phải của X-Forwarded-For; nếu ngoài Render còn Cloudflare thì đặt 2)
  LBAI_SETUP_CODE=...   mã bí mật bắt buộc nhập ở trang "Thiết lập lần đầu" → người lạ vào trước không chiếm được quyền quản trị
  LBAI_COOKIE_SECURE=1  bắt buộc khi chạy HTTPS
Chạy thử trên Render (file render.yaml có sẵn):
  1) Đẩy mã lên GitHub; trên Render chọn New + → Blueprint → chọn repo (repo private thì cấp quyền cho Render đọc repo).
  2) Khi được hỏi LBAI_SETUP_CODE, tự nhập một chuỗi bí mật (đừng ghi vào file).
  3) Mở địa chỉ https://<tên>.onrender.com → nhập mã thiết lập và tạo tài khoản quản trị NGAY, trước khi gửi link cho ai.
Gói free: đĩa tạm thời (khởi động lại là mất dữ liệu) và "ngủ" sau 15 phút không dùng → chỉ để chạy thử với dữ liệu giả.
Chạy thật: dùng gói trả phí có đĩa lưu bền (LBAI_DATA=/var/data) hoặc VPS, và sao lưu thư mục dữ liệu hằng ngày.

8. SAO LƯU TỰ ĐỘNG RA KHO NGOÀI (để bản free của Render không mất dữ liệu)
-------------------------------------------------------------------------
Ứng dụng tự đẩy bản sao (CSDL + file tải lên, nén zip) ra kho ngoài vài phút một lần khi có thay đổi, đẩy lần cuối khi bị tắt (SIGTERM),
và tự khôi phục khi khởi động lại mà chưa có CSDL cục bộ. Có đĩa lưu bền thì dữ liệu sẵn trên đĩa, không khôi phục đè.
  Cách A — Supabase Storage (miễn phí):
    1) Tạo một dự án Supabase RIÊNG chỉ để sao lưu (đừng dùng chung dự án khác, vì service key có toàn quyền với dự án đó).
    2) Lấy Project URL (https://xxxx.supabase.co) và service_role key ở Project Settings → API.
    3) Trên Render đặt LBAI_BACKUP_URL và LBAI_BACKUP_KEY. Ứng dụng tự tạo bucket riêng tư "lbai-backup".
    Gói free của Supabase giới hạn ~50 MB mỗi file: bản sao lưu lớn hơn LBAI_BACKUP_CHUNK_MB (mặc định 40) được tự chia thành nhiều phần và ghép lại khi khôi phục. Tổng một bản tối đa LBAI_BACKUP_MAX_MB (mặc định 900); kho Supabase free chỉ có 1 GB nên khi gần đầy hãy chuyển sang gói có đĩa lưu bền.
  Cách B — thư mục: LBAI_BACKUP_DIR=/duong/dan (ổ gắn ngoài / ổ mạng).
  LBAI_BACKUP_INTERVAL=300  giây giữa hai lần kiểm tra. Mỗi ngày có thêm bản riêng quay vòng 7 ngày (daily-0 … daily-6) để cứu khi dữ liệu bị hỏng.
An toàn: nếu khôi phục khi khởi động bị LỖI (mạng, sai khóa, file hỏng) thì ứng dụng TẠM DỪNG sao lưu để không ghi đè bản tốt bằng CSDL trống;
quản trị viên thấy cảnh báo đỏ và cần xử lý nguyên nhân rồi khởi động lại.
Giới hạn: nếu dịch vụ bị tắt đột ngột (mất điện/crash) có thể mất tối đa vài phút dữ liệu mới nhất. Dữ liệu học sinh lưu ở kho ngoài là dữ liệu cá nhân:
dùng bucket riêng tư, giữ khóa bí mật, và xem lại yêu cầu pháp lý về lưu trữ dữ liệu ngoài Việt Nam.

9) IMPORT HÀNG LOẠT CHUYÊN ĐỀ (tools/bulk_import.js)
  Dùng khi có cả thư mục PDF chuyên đề (ví dụ "TOÁN 9", 33 file). Chạy đúng đường import của giao diện web nên kết quả giống hệt khi bấm tay.
  File chuyên đề thường KHÔNG có đáp án: Claude giải từ ảnh các câu rồi nạp đáp án bằng lệnh apply.
  Cần Node.js và Chrome trên máy. Đặt thông tin đăng nhập giáo viên trong biến môi trường (KHÔNG gõ mật khẩu vào lệnh, KHÔNG ghi vào file):
      setx LBAI_USER "tên đăng nhập"      setx LBAI_PASS "mật khẩu"      (mở lại cửa sổ lệnh / VS Code sau khi đặt)
      LBAI_URL mặc định là https://learning-by-ai.onrender.com
  Lệnh:
      node tools/bulk_import.js status                              xem chuyên đề nào đã có, còn bao nhiêu câu thiếu đáp án
      node tools/bulk_import.js import "TOÁN 9" --only 05           import (bỏ --only để import cả thư mục; chuyên đề đã có thì bỏ qua, --again để ép)
      node tools/bulk_import.js sheets 05                           xuất ảnh các câu chưa có đáp án vào tools/_work/05 (Claude đọc và giải)
      node tools/bulk_import.js apply tools/answers/05.txt --dry    xem trước; bỏ --dry để ghi. --force để ghi đè đáp án đã có
  Thêm --local để chạy thử trên máy chủ tạm của máy này (không đụng web thật).
  Lưu ý: ảnh cắt và phân dạng do trình duyệt trên WEB THẬT thực hiện, nên web phải đang chạy bản code mới nhất.

10. AI GIẢI ĐÁP ÁN KHI IMPORT ĐỀ (tùy chọn; mặc định dùng Google Gemini gói MIỄN PHÍ)
   - Bật: lấy khóa miễn phí ở Google AI Studio, đặt biến môi trường GEMINI_API_KEY trên MÁY CHỦ (Render: Environment → GEMINI_API_KEY; chạy máy nhà: đặt biến
     môi trường rồi chạy lại). Không cần cài thêm gói nào. Không bao giờ dán khóa vào chat, mã nguồn hay file cấu hình trong repo.
   - Model mặc định gemini-3.8-flash; nếu Google đổi tên model thì đặt LBAI_AI_MODEL_GEMINI=<tên model hiện hành>.
   - Dùng: (a) Import đề mới → tick "Nhờ AI giải đáp án" (áp dụng cho câu chưa đọc được đáp án; đề chụp ảnh cũng được vì ảnh đi qua OCR + cắt từng câu);
     (b) Quản lý & sửa đáp án → "🤖 AI giải câu chưa có đáp án" cho các câu đang chọn/đang lọc.
   - Đáp án AI luôn có nhãn 🤖 kèm mức tin cậy tới khi giáo viên bấm "Đã kiểm tra" (hoặc tự sửa đáp án). Lọc "Đáp án AI chưa xác nhận" để rà lại.
     Khi giao bài mà còn đáp án AI chưa xác nhận, hệ thống hỏi lại. AI miễn phí có thể sai, nhất là câu khó — câu cần độ chính xác cao hãy tự giải/duyệt kỹ.
   - Quyền riêng tư: chỉ ảnh/chữ của câu hỏi được gửi đi (không có tên, lớp hay thông tin học sinh). Ở gói miễn phí, Google ghi rõ nội dung gửi lên CÓ THỂ được
     dùng để cải thiện sản phẩm của Google → đừng gửi đề còn mật; hệ thống luôn hỏi xác nhận trước khi gửi.
   - Giới hạn: gói miễn phí có giới hạn số yêu cầu mỗi phút/ngày (Google quy định và có thể thay đổi): hệ thống gửi từng câu một, tự thử lại khi chạm giới hạn
     theo phút, và báo rõ khi hết hạn mức ngày. Ngoài ra có giới hạn LBAI_AI_HOURLY=400 câu/giờ/giáo viên.
   - Tùy chọn trả phí chính xác hơn: LBAI_AI_PROVIDER=claude + ANTHROPIC_API_KEY + pip install -r requirements.txt (model mặc định claude-opus-5-5, đổi bằng
     LBAI_AI_MODEL_CLAUDE, ví dụ claude-haiku-5-5 cho rẻ).

11. BĂNG THÔNG RENDER (gói Hobby/free chỉ có 5 GB lưu lượng RA mỗi tháng cho cả workspace; vượt thì toàn bộ dịch vụ bị khóa tới đầu tháng sau)
   - Lưu lượng đẩy lên kho sao lưu (Supabase) cũng bị tính. Vì vậy sao lưu đã được làm TIẾT KIỆM: ảnh/file tải lên nằm ở các gói bất biến (img-…, up-…) chỉ gửi một lần,
     còn `latest.zip` chỉ chứa CSDL đã bỏ ảnh (nhỏ); chu kỳ mặc định 30 phút (LBAI_BACKUP_INTERVAL). Bản sao lưu kiểu cũ (một zip chứa cả ảnh) vẫn khôi phục được;
     lần sao lưu đầu tiên sau khi nâng cấp sẽ chuyển sang kiểu mới (gửi các gói ảnh một lần duy nhất).
   - Giao diện được nén gzip, trình duyệt giữ đệm (ETag → 304), ảnh theo mã giữ 1 năm → người dùng quay lại gần như không tốn băng thông.
   - Muốn chạy ngay khi Render đang bị khóa: chạy run-public.bat trên máy cá nhân (cần cloudflared): hệ thống chạy tại máy, Cloudflare Quick Tunnel đưa ra Internet
     miễn phí; đường dẫn trycloudflare.com ĐỔI MỖI LẦN CHẠY và không có cam kết hoạt động liên tục. Trước khi Render chạy lại hãy TẮT máy chủ trên máy cá nhân
     (chỉ một nơi được ghi vào kho sao lưu), để Render khôi phục đúng bản mới nhất.


12. CHUYỂN SANG FLY.IO (phương án dự phòng khi Render không đủ; chi phí ước tính khoảng 3–5 USD/tháng, cần thẻ thanh toán)
   Đã có sẵn Dockerfile, fly.toml, .dockerignore. Dữ liệu nằm ở đĩa bền (/data) nên không phải khôi phục mỗi lần khởi động; vẫn nên giữ sao lưu Supabase.
   Các bước (chạy ở thư mục dự án, cần cài flyctl và đăng nhập `fly auth login`):
     1) fly apps create learning-by-ai          (đổi tên nếu trùng, nhớ sửa dòng app trong fly.toml)
     2) fly volumes create lbai_data --region sin --size 1
     3) fly secrets set LBAI_SETUP_CODE=...  LBAI_BACKUP_URL=...  LBAI_BACKUP_KEY=...  GEMINI_API_KEY=...     (tự nhập giá trị, không ghi vào file hay gửi vào chat)
        Lần đầu muốn lấy lại dữ liệu hiện có: giữ LBAI_BACKUP_URL/KEY trỏ tới kho Supabase đang dùng, hệ thống tự khôi phục khi đĩa còn trống.
     4) fly deploy
     5) fly status / fly logs để kiểm tra; đường dẫn dạng https://learning-by-ai.fly.dev
   Lưu ý: CHỈ MỘT nơi được ghi vào kho sao lưu. Trước khi bật Fly, hãy tắt dịch vụ Render (hoặc xóa LBAI_BACKUP_KEY ở Render), và ngược lại.
   Chạy 1 máy duy nhất (SQLite không chia sẻ giữa nhiều máy): `fly scale count 1`.

13. PHẠT BÀI ĐƯỢC GIAO KHÔNG LÀM + HỌC SINH TỰ XEM ĐIỂM
   - Mỗi bài giáo viên giao CÓ HẠN NỘP mà đến hạn học sinh vẫn chưa nộp → bị trừ 5.000 điểm (mặc định) cho mỗi bài. Trừ vào tháng của hạn nộp.
   - Bài không đặt hạn nộp thì không bị trừ (hệ thống không biết lúc nào là quá hạn). Gia hạn bài thì điểm bị trừ được tính lại (hết trừ).
   - Giáo viên đổi mức phạt ở tab "Điểm danh" > "Phạt đi muộn · Thưởng điểm" (ô "Phạt không làm bài"; áp dụng từ tháng đặt trở đi; 0 = tắt).
     Thống kê đi học có thêm cột "Phạt không làm bài" và điểm ròng đã trừ khoản này.
   - Học sinh xem ở trang "Bài của tôi" > tab "Điểm của tôi": điểm ròng từng tháng, chi tiết thưởng bài kiểm tra, thưởng luyện tập, phạt đi muộn, các bài quá hạn chưa nộp.

14. TAB "QUẢN LÝ ĐIỂM" (giáo viên / quản trị, trang Lớp & học sinh)
   - Bảng cả lớp (hoặc tất cả lớp bạn quản lý): điểm cộng, điểm trừ, điểm hiện tại (ròng), xếp hạng cao → thấp. Học sinh âm điểm bị bôi đỏ.
   - Chọn "Từ trước đến nay" (mặc định) hoặc từng tháng. Bấm "Chi tiết" (hoặc bấm vào hàng) xem lịch sử từng khoản: thưởng bài kiểm tra, thưởng tự luyện tập,
     phạt đi muộn, phạt bài quá hạn không làm; có số dư lũy kế và tổng hợp theo tháng. Có nút tải CSV.
   - Điểm cộng = thưởng bài kiểm tra + thưởng tự luyện tập. Điểm trừ = phạt đi muộn + phạt không làm bài. Điểm hiện tại = cộng − trừ (cùng cách tính với tab "Điểm của tôi" của học sinh).

15. GIÁO VIÊN ĐIỀU CHỈNH ĐIỂM
   - Trong tab "Quản lý điểm" > "Chi tiết" của học sinh: ô "Điều chỉnh điểm" (số dương = cộng, số âm = trừ, bắt buộc ghi lý do, có thể chọn ngày).
   - Khoản phạt tự động (đi muộn, không làm bài) có nút "Miễn": hoàn lại đúng số điểm bị trừ (vd. học sinh nghỉ học có phép), ghi thành một khoản điều chỉnh.
   - Khoản điều chỉnh có nút "Xóa" để hủy. Mọi thao tác được ghi nhật ký. Học sinh thấy khoản điều chỉnh (kèm lý do) ở tab "Điểm của tôi".
   - Lưu ý: khoản "Miễn" là khoản cộng riêng, không xóa khoản phạt gốc. Nếu sau đó gia hạn bài (phạt gốc tự mất) thì nên xóa khoản miễn để điểm không dư.

16. BÀI NÀO ĐƯỢC CỘNG ĐIỂM / BỊ TRỪ ĐIỂM
   - Mỗi bài giao có HAI ô tick riêng: "Cộng điểm" (học sinh đạt mức thưởng thì được cộng, mục "Thưởng bài kiểm tra") và "Trừ điểm" (quá hạn nộp mà chưa nộp thì bị trừ).
     Đặt khi tạo bài (mặc định cả hai đều có) và đổi bất kỳ lúc nào ở tab "Bài đã giao" (cột "Tính điểm": ＋ Cộng, − Trừ).
   - Ví dụ: bài chỉ để khuyến khích → tick Cộng, bỏ Trừ; bài bắt buộc phải nộp → tick Trừ, bỏ Cộng; bài chỉ để luyện → bỏ cả hai.
   - Đổi tick là điểm tính lại ngay (điểm không lưu cứng). Bài đã giao từ trước mặc định có cả hai. Điểm cộng luyện tập tự do không phụ thuộc các ô tick này.

17. VI PHẠM TRONG BUỔI HỌC (mất trật tự · dùng điện thoại · ăn quà vặt)
   - Tab "Điểm danh" > "Điểm danh": ba cột nhập SỐ LẦN trong buổi học (chỉ nhập được khi học sinh đi học). Mỗi lần trừ 5.000 điểm (mặc định).
   - Đổi mức phạt mỗi lần ở "Phạt đi muộn · Thưởng điểm" (ô "Vi phạm trong buổi học", áp dụng từ tháng đặt trở đi; 0 = tắt).
   - Điểm trừ vào "Điểm hiện tại": hiện trong thống kê tháng (cột "Vi phạm (lần)" và "Phạt vi phạm", có trong CSV), tab "Quản lý điểm" (lịch sử từng ngày) và tab "Điểm của tôi" của học sinh.
   - Học sinh nghỉ học thì số lần vi phạm bị xóa. Nhập sai (âm, quá 99, không phải số nguyên) bị từ chối. Muốn miễn một khoản: "Miễn" trong lịch sử điểm của học sinh.

18. IMPORT ĐỀ CÓ KÈM LỜI GIẢI TRONG CÙNG FILE
   - Dạng file: vài trang đầu là đề (PHẦN I / II / III), các trang sau là lời giải bắt đầu lại bằng chữ "PHẦN I" lần thứ hai; mỗi câu được in lại, có dòng "Lời giải" và đáp án ngay sau đó
     (Phần I: "Chọn D"; Phần II: "a) Đúng. b) Sai. …"; Phần III: "Đáp án: …").
   - Khi import (nút "Import đề" > chọn file) có ô tick "📘 File đề có kèm lời giải". Tick thì hệ thống ép tách đề / lời giải theo thứ tự trong file:
     lấy đáp án sau chữ "Lời giải" của từng câu, cắt ảnh lời giải từng câu gắn vào đúng câu trong đề (Phần I, II, III khớp theo số câu của từng phần).
   - Không tick vẫn tự nhận ra khi dấu hiệu rõ (PHẦN I lặp lại hoặc số câu quay về 1 và câu đầu in lại đúng câu 1 của đề, có nhiều dòng "Lời giải").
     Hai đề nối nhau không có lời giải thì không bị cắt nhầm.
   - File có tiêu đề riêng ("HƯỚNG DẪN GIẢI", "ĐÁP ÁN") hoặc có bảng đáp án cuối đề vẫn đọc như trước.

19. HỌC SINH BÁO ĐÁP ÁN SAI · GIÁO VIÊN / QUẢN TRỊ DUYỆT
   - Học sinh xem lại bài (bài kiểm tra khi đã được xem đáp án, hoặc bài tự luyện): mỗi câu chấm tự động có nút "🚩 Báo đáp án sai". Học sinh chọn đáp án mình cho là đúng
     (có thể bỏ trống), ghi lý do và đính kèm tối đa 3 ảnh (ảnh được thu nhỏ trước khi gửi). Mỗi câu chỉ báo một lần khi đang chờ duyệt; tối đa 30 báo cáo chờ duyệt mỗi học sinh.
   - Giáo viên / quản trị: tab "🚩 Báo đáp án sai" (số chờ duyệt hiện trên tab) xem câu hỏi, đáp án hiện tại, đề xuất, ghi chú và ảnh của học sinh; chọn đáp án đúng rồi
     "Duyệt và sửa đáp án" hoặc "Từ chối". Giáo viên chỉ thấy báo cáo của bài / ngân hàng của mình; quản trị thấy tất cả.
   - Khi duyệt: đáp án được sửa ở ngân hàng câu hỏi, mọi đề đã giao có câu đó (mã đề đã đảo phương án được đối chiếu theo nội dung phương án) và bài tự luyện của lớp;
     các bài kiểm tra đã nộp được CHẤM LẠI nên điểm kiểm tra và điểm thưởng tự cập nhật. Học sinh thấy trạng thái (chờ duyệt / đã duyệt / từ chối kèm lời giáo viên) ngay trong màn xem lại.
   - Lưu ý: điểm cộng của bài tự luyện đã được cộng trước đó (điểm thưởng theo từng câu) không tính lại; chỉ điểm số của bài luyện tập được chấm lại.

20. MỘT FILE CHỨA NHIỀU ĐỀ + AI VIẾT LỜI GIẢI
   - Import ở chế độ "📑 Đây là các đề thi": nếu một file gồm nhiều đề nối tiếp (mỗi đề mở đầu bằng "PHẦN I", số câu quay lại 1; nhãn "ĐỀ SỐ n" nằm trong đề),
     hệ thống tự tách thành từng đề trong cùng nhóm đề. Số đề lấy từ nhãn "ĐỀ SỐ n"; nhãn trùng thì lấy số trống nhỏ nhất kế tiếp. Câu giống chữ ở hai đề khác nhau không bị bỏ là trùng.
     Không ở chế độ đề thi thì file vẫn được đọc như một đề / một chuyên đề như trước.
   - Câu trắc nghiệm bị mất nhãn "A." vì công thức (chỉ còn B. C. D.) vẫn được nhận là trắc nghiệm.
   - AI giải đáp án (Gemini/Claude) nay viết thêm LỜI GIẢI CHI TIẾT từng bước, lưu vào lời giải của câu với dòng đầu "🤖 Lời giải do AI viết (giáo viên chưa kiểm tra)".
     Đáp án AI vẫn gắn nhãn 🤖 cho tới khi giáo viên xác nhận. Giới hạn mặc định 400 câu AI mỗi giờ (LBAI_AI_HOURLY): file lớn nên chạy AI làm nhiều lượt
     (dùng nút "AI giải câu chưa có đáp án" trong Quản lý ngân hàng cho phần còn lại).

21. TỰ ĐỘNG SAO LƯU DỮ LIỆU TỪ FLY VỀ MÁY TÍNH (mỗi đêm, giữ 7 ngày, tuần mới ghi đè)
   - Tệp: tools\fly-backup.ps1 (sao lưu một lần) và tools\install-fly-backup-task.ps1 (tạo lịch chạy mỗi ngày 23:30 trong Windows Task Scheduler).
   - Cách hoạt động: kết nối vào máy Fly bằng flyctl đã đăng nhập sẵn (không lưu mật khẩu/khóa nào trong tệp), chụp CSDL nhất quán bằng SQLite backup API cùng thư mục uploads,
     nén thành một tệp .tgz rồi tải về. Nếu máy Fly đang tắt (tự tắt khi không có người dùng) thì tự bật lên trước.
   - Kết quả nằm ở %USERPROFILE%\lbai-backups: lbai-Mon.tgz ... lbai-Sun.tgz (mỗi thứ trong tuần một tệp, sang tuần mới tệp cùng thứ bị ghi đè) và backup.log.
   - Bật lịch (chạy một lần):  powershell -ExecutionPolicy Bypass -File tools\install-fly-backup-task.ps1     Tắt lịch:  Unregister-ScheduledTask -TaskName 'LBAI Fly Backup' -Confirm:$false
     Máy tính phải bật lúc 23:30; nếu tắt thì tác vụ chạy ngay khi máy bật lại. Chạy tay bất kỳ lúc nào:  powershell -ExecutionPolicy Bypass -File tools\fly-backup.ps1
   - Khôi phục: giải nén tệp .tgz (tar -xzf lbai-Mon.tgz) được lbai.db và thư mục uploads; đưa lên ổ đĩa Fly (/data) khi ứng dụng đang dừng, rồi khởi động lại.
   - Bản sao lưu chứa dữ liệu học sinh (tên, điểm, bài làm): giữ máy tính và thư mục lbai-backups an toàn, không chia sẻ ra ngoài.

22. ĐO THỜI GIAN LÀM BÀI · PHÁT HIỆN KHOANH BỪA
   - Bảng "Kết quả" của từng bài đã giao (tab "Bài đã giao" > "Kết quả") có cột "Thời gian làm": từ lúc học sinh bấm "Bắt đầu làm bài" đến lúc nộp, kèm số giây trung bình mỗi câu.
     Phía trên có thời gian làm trung vị của lớp (khi có ít nhất 4 bài đã nộp).
   - Bài làm bị gắn cờ "⚠ Quá nhanh" (nền cam) khi trung bình dưới 15 giây mỗi câu (đổi bằng biến LBAI_FAST_SEC_PER_Q), hoặc chưa bằng 35% thời gian trung vị của lớp.
     Có ô "Chỉ hiện bài làm quá nhanh" để lọc. Xem bài làm của học sinh cũng hiện thời gian và cờ. Tệp CSV có thêm thời gian làm (giây), giây mỗi câu, cờ quá nhanh.
   - Lưu ý: thời gian tính cả lúc học sinh mở bài mà để đó (bài không giới hạn thời gian có thể thành hàng giờ); cờ chỉ là gợi ý để giáo viên xem lại, không tự trừ điểm.

23. ĐỀ IN CÓ ĐẦU TRANG VÀ CUỐI TRANG
   - Đầu trang: mã QR vào hệ thống (địa chỉ đăng nhập) và địa chỉ web. Cuối trang: dòng "Made by Nguyệt Anh : 0966092547". Áp dụng cho mọi bản in đề / đáp án từ AI Copilot và từ tab "Bài đã giao".
   - In thường: đầu và cuối lặp lại ở MỌI trang. In kèm phiếu trả lời chấm ảnh: đầu ở đầu mỗi đề, cuối ở cuối mỗi đề, còn trang phiếu giữ nguyên để chấm ảnh không lệch.
   - Địa chỉ trong QR lấy theo địa chỉ đang mở trang (vd. https://learning-by-ai.fly.dev). Chạy trên máy cá nhân thì dùng địa chỉ mạng nội bộ của máy chủ; nếu không có thì chỉ in dòng chữ không có QR.
   - Muốn đổi dòng "Made by …": sửa hằng PRINT_FOOT trong public/app.js.

24. GIAO DIỆN MỚI VÀ BÀI ĐĂNG CÔNG KHAI / RIÊNG TƯ
   - Giao diện mọi màn hình theo bộ nhận diện (#2a2b86 / #fcaf16, Montserrat + Inter), lề trái phải hẹp; lớp phủ nằm ở public/theme.css (nạp sau style.css, app.css). Đầu trang có ô tìm kiếm chung và chuông thông báo.
   - Bảng tin 3 cột: bên trái hồ sơ + liên kết, giữa bài đăng (Nổi bật / Mới nhất), bên phải giáo viên nổi bật. Học sinh và phụ huynh xem được bảng tin.
   - Giáo viên khi đăng chọn "Công khai (publish)" hoặc "Riêng tư". Riêng tư thì chọn cả lớp hoặc từng người (học sinh, phụ huynh, giáo viên khác). Bài đã đăng đổi quyền xem bằng nút "Quyền xem".
   - Người không được chia sẻ không thấy bài, không thích / lưu / bình luận và không tải được tệp đính kèm (trả về như bài không tồn tại). Quản trị xem được tất cả.

25. IMPORT FILE NHIỀU CHUYÊN ĐỀ (BỘ ĐỀ THEO BÀI HỌC)
   - Khi import đề, tick "📚 File có nhiều chuyên đề / bài học": hệ thống tự tách theo tiêu đề "§1 …", "CHUYÊN ĐỀ 2: …", "BÀI 3: …". Mỗi tiêu đề là một chuyên đề; các câu đứng sau tiêu đề thuộc chuyên đề đó.
   - Tên chuyên đề lấy từ tiêu đề, chuẩn hóa chữ hoa/thường ("ĐƠN THỨC NHIỀU BIẾN" → "Đơn thức nhiều biến"). Các tiêu đề cùng tên (vd. 3 bài "Hằng đẳng thức đáng nhớ") được gộp làm một chuyên đề. Tiêu đề dài bị ngắt dòng được nối lại.
   - Tự bỏ biểu tượng bút đứng đầu câu ("L Câu 1.") và các dòng đầu / chân trang lặp lại ("Năm học … Trang 6/163").
   - Chuyên đề mới tự hiện trong danh sách chuyên đề luyện tập, nút Xem / sửa; đổi tên hàng loạt trong "Quản lý ngân hàng" (ô Chuyên đề ở thanh thao tác hàng loạt).
   - Không dùng chung với chế độ "Đây là các đề thi" (mỗi chế độ tách theo một kiểu).

26. HỎI BÀI (HỌC SINH GỬI ĐỀ, AI GIẢI, GIÁO VIÊN HỖ TRỢ)
   - Học sinh: trang "Bài của tôi" → tab "🙋 Hỏi bài": chọn môn, chụp / tải tối đa 4 ảnh đề (hoặc dán ảnh vào ô, hoặc gõ chữ) → "Gửi câu hỏi". AI giải từng bước ngay (mất tới ~1 phút). Mỗi học sinh tối đa 20 câu / ngày và 12 lần gọi AI / giờ (đổi bằng biến LBAI_HELP_HOURLY).
   - Trạng thái: 🤖 AI đã giải (AI chắc chắn) · ⏳ Đang chờ thầy cô (AI không chắc, AI lỗi / chưa bật khóa, hoặc học sinh bấm "Nhờ thầy cô giúp") · ✅ Thầy cô đã trả lời · Đã hiểu.
   - Giáo viên / quản trị: tab "🙋 Hỏi bài" ở trang Lớp & học sinh (có số câu đang chờ; chuông thông báo cũng báo). Chỉ thấy câu của học sinh thuộc lớp mình (quản trị thấy tất cả). Xem ảnh đề, lời giải AI và độ tin cậy; viết lời giải gửi học sinh, hoặc bấm "Xác nhận lời giải AI là đúng". Học sinh nhận thông báo trên chuông.
   - AI dùng chung khóa GEMINI_API_KEY / ANTHROPIC_API_KEY như phần giải đáp án. Chỉ gửi ảnh / chữ của đề cho AI, không kèm tên hay lớp. Chưa có khóa AI thì mọi câu hỏi chuyển thẳng cho giáo viên.
   - Khi Gemini báo quá tải (503 "high demand") hoặc chạm giới hạn: hệ thống tự đổi sang model dự phòng (LBAI_AI_MODEL_GEMINI_FALLBACK, mặc định gemini-2.5-flash rồi gemini-2.5-flash-lite) và thử lại tối đa LBAI_HELP_ATTEMPTS lần (mặc định 7). Vẫn lỗi thì câu hỏi chuyển cho giáo viên, học sinh có nút "🔄 Nhờ AI giải lại".
   - Tăng tốc hỏi bài: lượt đầu dùng model NHANH (LBAI_HELP_MODELS, mặc định gemini-2.5-flash rồi gemini-2.5-flash-lite) với ngân sách "suy nghĩ" nhỏ (LBAI_HELP_THINK, mặc định 1024; 0 = tắt); chỉ khi AI không chắc / không ra đáp án mới gọi thêm model mạnh (LBAI_AI_MODEL_GEMINI). Lời giải yêu cầu ngắn (≤ 1200 ký tự). Ảnh đề được thu nhỏ còn cạnh dài 1280px ngay trên máy học sinh. Trang tự hỏi lại kết quả mỗi 2 giây khi AI đang giải.

27. ĐÁP ÁN DẠNG BẢNG ĐI KÈM ĐỀ
   - Import đọc được bảng đáp án của đề thi cấu trúc mới (cuối file, dưới tiêu đề "PHẦN ĐÁP ÁN" / "ĐÁP ÁN"): Phần 1 "Câu 1 2 3 … 12" + "Chọn C C D …"; Phần 2 "Câu 13 14 15 16" + 4 hàng "a) Đ Đ Đ S", "b) …", "c) …", "d) …" (mỗi CỘT là một câu); Phần 3 "Câu 17 18 …" + "Chọn 4 14,8 …". Nhãn dòng đáp án có thể là Chọn / Đáp án / ĐA / Kết quả / Đáp số. Ô bị ngắt thành nhiều dòng vẫn đọc được. Dạng cũ ("Câu a) b) c) d)" + mỗi dòng một câu) vẫn dùng như trước.
   - File gồm NHIỀU ĐỀ mỗi đề kèm đáp án riêng ("Đề số 1 … PHẦN ĐÁP ÁN … PHẦN LỜI GIẢI … Đề số 2 …"): tự tách theo các dòng "Đề số n" và đọc từng đề với đáp án riêng (ví dụ file "10 đề thi học kỳ 1 Toán 9": 110 câu, đủ đáp án). Khi chọn "Đây là các đề thi" thì mỗi đề được lưu thành một đề riêng.
   - Đề đánh số lại từ 1 ở mỗi phần (Phần II: Câu 1–4, Phần III: Câu 1–6) trong khi bảng đáp án đánh số liên tục (13–16, 17–22): ghép theo thứ tự trong phần (chỉ khi số câu của phần bằng số mục trong bảng). Đánh số khớp nhau thì ghép trực tiếp theo số câu như cũ.

28. SỬA ĐÁP ÁN NGAY KHI XEM BÀI LÀM
   - Giáo viên mở Bài đã giao → Kết quả → Xem bài: mỗi câu trắc nghiệm / đúng-sai / trả lời ngắn có nút "✎ Sửa đáp án". Chọn đáp án ĐÚNG rồi bấm "Cập nhật & chấm lại".
   - Đáp án mới được sửa ở ngân hàng câu hỏi, mọi đề đã giao (kể cả mã đề đã đảo phương án) và bài tự luyện của học sinh có câu đó; tất cả bài đã nộp được chấm lại ngay (điểm chấm tay câu tự luận được giữ). Học sinh xem lại bài sẽ thấy điểm và đáp án mới.
   - Câu không có mã trong ngân hàng (đề cũ): chỉ sửa trong đề đã giao và chấm lại các bài cùng mã đề.
   - Chỉ giáo viên sở hữu bài giao (hoặc quản trị) sửa được; câu tự luận không có đáp án để sửa. Mỗi lần sửa được ghi nhật ký.
   - PDF xuất từ Word đôi khi lưu vài dòng của trang SAI THỨ TỰ (ví dụ "Câu 1", "Câu 2" và phương án của chúng nằm cuối trang). Import tự phát hiện chỗ "nhảy ngược" bất thường trong luồng chữ (cùng một cột) và chèn các dòng đó về đúng vị trí theo tọa độ; trang nhiều cột giữ nguyên. Nhờ vậy câu bị lẫn vẫn nhận đúng dạng, đúng đáp án và cắt ảnh đủ công thức.
   - Lời giải chi tiết (chữ và ảnh cắt) cũng được ghép theo thứ tự trong phần khi đề đánh số lại từ 1 mỗi phần còn phần đáp án đánh số liên tục: Đ/S và trả lời ngắn không còn nhận nhầm lời giải của câu trắc nghiệm cùng số. Nhận cả dòng "Lời giải:" (có dấu hai chấm) đứng riêng một dòng. Phần cuối lời giải của đề trước sót ở đầu trang (trước "PHẦN I") không bị coi là một câu hỏi.

Bảng tin: xem trước liên kết và sửa bài
- Liên kết http(s) trong bài đăng bấm được; liên kết YouTube (youtu.be, watch, shorts, embed) hiện ảnh bìa, bấm vào mới tải video (youtube-nocookie.com). Liên kết khác hiện thẻ tên miền. Máy chủ không tải nội dung liên kết.
- Tác giả (và quản trị) bấm "✎ Sửa" để đổi tiêu đề, nội dung, thẻ: PATCH /api/posts/<id> với title/text/tags (quyền xem và chia sẻ giữ nguyên nếu không gửi visibility).
- Bài đăng có nhiều ảnh / tệp (tối đa 10, mỗi tệp 15 MB; ảnh lớn được thu nhỏ trên trình duyệt). Ảnh hiện thành album, bấm để xem lớn; link YouTube trong nội dung vẫn hiện video cùng ảnh. Khi sửa bài có thể bỏ từng ảnh hoặc thêm ảnh: PATCH /api/posts/<id> với keep_files (mã tệp giữ lại, theo thứ tự) và files (tệp mới). Dữ liệu cũ (posts.file_id) tự chuyển sang bảng post_files khi khởi động.
- Xem lại bài tự luyện của học sinh (Lớp & học sinh → cột Tự luyện): giáo viên bấm "✎ Sửa đáp án" ở từng câu như ở bài được giao — đáp án được sửa ở ngân hàng, đề đã giao, các bài tự luyện có câu đó và bài đã nộp được chấm lại (POST /api/students/<id>/practice/<pid>/fix-answer). Học sinh vẫn có nút "🚩 Báo đáp án sai" khi xem lại bài tự luyện.
- Import lưu kèm file đề gốc (tối đa 20 MB, chỉ giáo viên chủ file / quản trị mở được) và số trang của từng câu, trang lời giải: ở màn xem bài làm / bài tự luyện có link "📄 File gốc · trang N · lời giải trang M" để đối chiếu đáp án đã import. Câu import trước bản này chỉ hiện tên file nguồn.

Điện thoại và app (PWA) — tên hiển thị "Learning with NA"
- Giao diện điện thoại (màn hình ≤ 760px): menu điều hướng cố định dưới đáy, khối 2 cột xếp 1 cột, bảng rộng vuốt ngang trong bảng, hàng tab vuốt ngang. Không trang nào tràn ngang.
- Cài như app: Android/Chrome bấm avatar → "📲 Cài app lên điện thoại" (hoặc nút ở trang đăng nhập, hoặc menu trình duyệt → Cài đặt ứng dụng). iPhone/iPad: Safari → Chia sẻ → Thêm vào MH chính (nút trong app hiện hướng dẫn này). Cần HTTPS (Fly/Render đã có); chế độ mạng LAN qua http:// vẫn dùng web bình thường nhưng không cài được.
- Tệp: public/manifest.webmanifest (tên, màu, icon), public/sw.js (service worker), public/icons/ (logo, favicon, icon 192/512, bản maskable, apple-touch-icon).
- Service worker chỉ lưu đệm tệp giao diện tĩnh (lấy mạng trước, mất mạng mới dùng bản lưu; vendor pdf.js/tesseract lưu lâu). Không bao giờ lưu /api/ (điểm, bài làm, đề, tệp tải lên). Khi đổi chiến lược lưu đệm, tăng VERSION trong sw.js để xóa bộ đệm cũ.
- Đổi logo: thay các ảnh trong public/icons/ (giữ tên tệp và kích thước).

Lấy đề từ trang web (AI Copilot → “🌐 Lấy đề từ trang web”, hoặc trong hộp “Import đề mới”)
- Dán link trang đề (VietJack, VnDoc, Tuyensinh247…; mỗi link một dòng, tối đa 20) → “⤓ Lấy nội dung từ link”. Máy chủ tải trang (POST /api/web/fetch, chỉ giáo viên/quản trị), bỏ menu, quảng cáo, danh sách link liên quan, đổi công thức MathML thành dạng một dòng (phân số a/b, x², √(…), hệ {…; …}) rồi đưa trang vào danh sách như một file .txt tên “web · <tiêu đề trang>.txt”. Bấm “Bắt đầu import” → chạy đúng bộ import đề (phân dạng, đọc đáp án / lời giải, chuyên đề, lưu theo đề).
- Hình vẽ / công thức dạng ẢNH không đọc thành chữ được: chỗ đó ghi “[hình]” và hộp lấy nội dung báo số ảnh để giáo viên xem lại câu đó (hoặc dùng công cụ cắt câu từ file).
- Không lấy được: trang cần đăng nhập, trang tải nội dung bằng JavaScript, link tới file PDF/Word (tải file về rồi import), trang chặn máy chủ tải tự động.
- An toàn: chỉ http/https cổng 80/443; chặn địa chỉ nội bộ (localhost, 10.x, 172.16–31.x, 192.168.x, 169.254.x, mạng riêng của Fly…) và kiểm lại sau mỗi lần chuyển hướng (server/webfetch.py); tối đa 3 MB/trang, 40 trang/10 phút mỗi giáo viên. Không gửi cookie hay thông tin người dùng tới trang nguồn; không dùng dịch vụ trung gian bên thứ ba.
- Nội dung đề thuộc bản quyền của trang nguồn: chỉ lấy đề được phép dùng cho lớp học của mình.

Kho đề (đề cố định giáo viên mở cho lớp tự luyện)
- Giáo viên: ở trang tạo đề bấm "📚 Đưa vào kho đề…" (đưa các mã đề đang soạn), hoặc ở trang Quản lý, tab "📚 Kho đề" bấm "＋ Thêm từ đề đã giao". Mỗi đề có: tên, khối, nhóm hiển thị (ví dụ "Kiểm tra định kỳ"), thời gian (0 = không giới hạn), giờ mở / đóng (tùy chọn), cho xem đáp án & lời giải hay không, và các lớp được xem. Tab Kho đề có Sửa, Ẩn/Hiện, Xóa và "Kết quả" (từng học sinh: số lần làm, điểm cao nhất, gần nhất; bấm số lần để xem bài gần nhất và sửa đáp án như bài tự luyện).
- Học sinh: tab "📚 Kho đề" ở trang Bài của tôi — chọn khối, tìm theo tên (bỏ dấu, "đề số 3" khớp "Đề số 03"), đề xếp theo nhóm; bấm đề đang mở để làm trên giao diện làm bài online, làm bao nhiêu lần cũng được, mỗi lần bốc ngẫu nhiên một mã đề. Nộp xong có điểm thang 10, đáp án và lời giải (nếu giáo viên cho xem); "Xem lại" bài gần nhất.
- Lượt làm lưu trong bảng practice (cột lib_id) nên hiện trong lịch sử tự luyện; KHÔNG cộng điểm thưởng (tránh làm lại một đề để lấy điểm); không bật giám sát chống gian lận. Xóa đề khỏi kho không xóa lịch sử đã làm.
- Bảng xếp hạng từng đề (bật mặc định, giáo viên tắt bằng ô "Hiện bảng xếp hạng cho học sinh" trong form đề; cột library.leaderboard): mỗi học sinh lấy lượt điểm cao nhất, bằng điểm thì lượt nhanh nhất; xếp điểm giảm dần, thời gian tăng dần, hạng kiểu thi đấu (1, 2, 2, 4). Học sinh bấm "🏆 Xếp hạng" ở dòng đề để xem top 50 (họ tên, lớp, điểm, thời gian, số lần) và dòng của mình; không lộ tên đăng nhập hay mã học sinh. Học sinh đã làm đề ít nhất một lần và đề cho xem đáp án thì bấm tên bạn để xem bài làm tốt nhất của bạn đó (mã xem là chuỗi ngẫu nhiên đổi mỗi lần khởi động lại máy chủ). Giáo viên thấy cột Hạng và Thời gian ở "Kết quả". API: GET /api/library/<id>/leaderboard và /leaderboard/<key>.
- Máy chủ: bảng library + library_classes; API /api/library (giáo viên: GET/POST, PATCH/DELETE /<id>, /<id>/results, /exams) và /api/library/my, /api/library/<id>/start (học sinh, chỉ đề của lớp mình, không ẩn, đang trong giờ mở).

Lịch sử làm bài & Sổ câu sai (học sinh)
- Chức năng: tab "📒 Lịch sử & câu sai" gom mọi bài đã nộp của chính học sinh (bài giao, tự luyện theo chuyên đề, kho đề): số bài, điểm trung bình /10, tỉ lệ đúng (tổng và theo dạng trắc nghiệm / đúng-sai / trả lời ngắn), 200 bài gần nhất và Sổ câu sai. Câu sai là câu điểm < 1 (kể cả bỏ trống); tự luận không tính. Cùng một câu (cùng mã câu) sai nhiều lần chỉ hiện một mục, kèm số lần sai; câu không có mã dùng khóa "<nguồn>:<mã bản ghi>:<chỉ số câu>". Học sinh đánh dấu "Đã hiểu" (bảng mistake_marks) hoặc bỏ đánh dấu.
- Quy tắc hiện đáp án: bài giao theo cấu hình xem đáp án của bài (can_reveal); kho đề hiện khi mục còn và "cho xem đáp án" bật (mục đã xóa thì hiện); tự luyện theo chuyên đề luôn hiện. Khi chưa được hiện chỉ trả câu hỏi, bài làm, đúng/sai và reveal_note — không có key, sol, solImg — và câu đó không làm lại được.
- Làm lại câu sai: chọn tối đa 40 câu được phép hiện đáp án, tạo lượt tự luyện "Làm lại câu sai" (practice.no_bonus = 1) — nộp như tự luyện nhưng KHÔNG cộng điểm thưởng; lượt này cũng vào lịch sử.
- API (học sinh): GET /api/me/history · GET /api/me/mistakes?source=assign|practice|library&type=mcq|tf|short&resolved=0|1 · POST /api/me/mistakes/resolve {qkey, resolved} · POST /api/me/mistakes/practice {qkeys:[...]} (trả cùng dạng /api/practice/start, nộp tại /api/practice/<id>/submit).

Giao diện làm bài online (public/app.js runExam, CSS .xm-*/.xs-* trong theme.css)
- Toàn màn hình: thanh trên ghi "Tên, lớp — tên bài · mã đề", số vi phạm (khi bật giám sát) và đồng hồ đếm ngược (đổi màu và nhấp nháy ở phút cuối).
- Câu hỏi chia theo Phần I (trắc nghiệm nhiều phương án), Phần II (đúng/sai), Phần III (trả lời ngắn), Phần IV (tự luận), đánh số lại từ Câu 1 trong mỗi phần; phương án dạng thẻ có chữ cái khoanh tròn.
- Cột phải "Phiếu trả lời": ô tô theo từng câu (bấm ô để chọn trắc nghiệm, bấm số câu để cuộn tới câu), "Đã trả lời x/y câu", nút "Nộp bài". Trên điện thoại phiếu ẩn sau nút "Phiếu trả lời" ở đáy màn hình và trượt lên khi bấm.
- Hình mờ chéo tên, lớp, tên đăng nhập của học sinh phủ trên đề để ảnh chụp/ảnh quay lộ ra người làm.
- Công thức nhập dạng LaTeX chưa được hiển thị thành ký hiệu toán; câu hỏi hiện theo chữ/ảnh như trong ngân hàng.

Chống gian lận khi làm bài online (giám sát)
- Khi giao bài: mục "🛡 Chống gian lận khi làm online" — bật giám sát (mặc định bật) và "Tự nộp bài khi vi phạm N lần" (0 = chỉ ghi lại). Bật/tắt lại ở tab "Bài đã giao" (ô 🛡 Giám sát); đổi N qua PATCH /api/assignments/<id> {proctor, proctor_max}.
- Học sinh được báo trước khi bắt đầu. Trong lúc làm, trình duyệt ghi nhận: rời trang bài làm (chuyển tab, mở ứng dụng khác — visibilitychange), chuyển sang cửa sổ khác (mất focus > 0,7 giây, cả khi mở công cụ chụp màn hình Win+Shift+S), phím Print Screen / Cmd+Shift+3/4/5, sao chép / cắt nội dung đề (bị chặn), dán vào bài làm (bị chặn), thoát toàn màn hình (nút "⛶ Làm bài toàn màn hình" trên máy tính / Android), mở cùng bài ở 2 tab, mở lại bài ở tab / thiết bị khác (chỉ ghi, không tính vi phạm). Đề bị làm mờ khi rời trang; mỗi lần vi phạm học sinh thấy cảnh báo và số lần; đủ N lần thì bài tự nộp.
- Máy chủ lưu trong submissions.proctor (JSON: số lần theo loại, nhật ký thời điểm tính từ lúc bắt đầu, thời gian vắng mặt, số tab/thiết bị, bị tự nộp hay không) qua POST /api/assignments/<id>/proctor (chỉ khi bài đang mở). Giáo viên thấy cột "Giám sát" ở Kết quả (bấm số để xem chi tiết, lọc "chỉ hiện bài có cảnh báo", CSV có thêm cột) và phần tóm tắt khi Xem bài.
- Giới hạn (nói rõ với giáo viên): trang web không phát hiện được chụp màn hình bằng nút cứng điện thoại, chụp bằng máy khác, hay hỏi bạn ngoài đời; một số sự kiện có thể do lý do vô tình (thông báo bật lên, kéo thanh thông báo). Đây là dấu hiệu để xem xét, không phải bằng chứng chắc chắn. Áp dụng cho bài được giao; tự luyện không giám sát.

Đề từ ảnh (không cần nhận dạng chữ)
- Giáo viên (tab "📷 Đề từ ảnh") hoặc học sinh (nút "Gửi đề cho thầy cô" ở Kho đề) chụp ảnh đề giấy; đề gồm các trang ảnh và một phiếu trả lời theo số câu từng phần (trắc nghiệm / đúng-sai / trả lời ngắn / tự luận, mặc định 12/4/6/0). Giáo viên điền đáp án (và lời giải chữ tùy chọn), rồi "Đưa vào kho" hoặc "Giao bài" qua POST /api/photo-exams/<id>/exam. Đề học sinh gửi thuộc giáo viên chủ lớp, chờ giáo viên điền đáp án và công bố.
- Câu chưa có đáp án vẫn công bố được nhưng không chấm và không tính vào điểm tối đa (như câu tự luận); khi giáo viên lưu đáp án (PATCH /api/photo-exams/<id>), máy chủ cập nhật mọi bản sao (kho đề, bài đã giao, lượt tự luyện) và chấm lại các bài đã nộp. Đã có bài làm thì không đổi được trang ảnh / số câu (409). Mã câu cố định dạng ph<id>_<số>. Bảng photo_exams; ảnh tải qua POST /api/photo-exams/img (JPEG/PNG ≤ 3 MB, học sinh tối đa 60 ảnh / 10 phút).

TÀI LIỆU THAM KHẢO (tab "Tài liệu tham khảo")
- Kho link: giáo viên ghim link hay (YouTube, TikTok, Facebook hoặc trang web https bất kỳ) kèm môn, khối, chuyên đề, ghi chú; học sinh thấy các link đã ghim của giáo viên lớp mình và có thể đề xuất link (chỉ YouTube / TikTok / Facebook, tối đa 20 đề xuất chờ duyệt), giáo viên duyệt hoặc từ chối.
- Máy chủ chỉ lưu link (bảng ref_links): không tải link, không tìm kiếm, không gọi ra ngoài, không cần khóa API hay biến môi trường. Link được chuẩn hóa (bỏ tham số theo dõi) để phát hiện trùng; link tới máy trong mạng nội bộ bị từ chối. Với link YouTube, API trả thêm yt_id để giao diện nhúng video.

ĐỒNG HỒ ĐẾM NGƯỢC KỲ THI VÀO LỚP 10
- Thẻ đếm ngược (public/countdown.js, chèn vào ô #lb-countdown) mốc 00:00 ngày thi theo giờ Việt Nam. Cài đặt chung lưu ở bảng site_settings (key exam_countdown, JSON {date,title,show}); mặc định 01/06/2027.
- API: GET /api/site/countdown (mọi tài khoản đã đăng nhập; trả date, title, show, can_edit) · PUT /api/site/countdown {date YYYY-MM-DD năm 2024–2100, title 1–80 ký tự, show true/false} (chỉ quản trị; ghi nhật ký countdown_set). Quản trị sửa bằng nút ✏️ trên thẻ.
