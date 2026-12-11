# Dòng tiền

Web app tiếng Việt để theo dõi thu chi của tài xế Xanh SM, số dư theo ví, khoản phải trả, khoản sẽ thu và tiền tip. Dự án dùng HTML, CSS và JavaScript thuần, không cần cài dependency hoặc build.

## Chạy thử

Mở `index.html` trong trình duyệt hoặc phục vụ thư mục này bằng một máy chủ web tĩnh. Service worker và chế độ ngoại tuyến chỉ hoạt động trên HTTPS hoặc localhost.

## Đưa lên GitHub Pages

1. Tạo một repository GitHub (repository công khai dùng được với GitHub Pages trên gói miễn phí).
2. Đưa các tệp trong thư mục dự án lên nhánh `main`.
3. Vào **Settings → Pages**, chọn **Deploy from a branch**, chọn nhánh `main` và thư mục `/(root)`, rồi lưu.
4. Mở URL Pages do GitHub cung cấp. Trên iPhone, mở URL bằng Safari, chọn **Chia sẻ → Thêm vào MH chính**.

## Dữ liệu và riêng tư

Các số tiền được nhập và hiển thị theo nghìn đồng (k): nhập `717` nghĩa là `717k` (717.000 ₫). Giao dịch được lưu trong bộ nhớ của trình duyệt trên thiết bị hiện tại; ứng dụng không gửi số liệu tài chính lên GitHub hay máy chủ khác. Vì vậy dữ liệu không tự đồng bộ giữa iPhone và thiết bị khác. Dùng nút sao lưu để tải tệp JSON và nút khôi phục để nhập tệp đó; khôi phục sẽ thay thế dữ liệu hiện có trên thiết bị.

Số dư ban đầu được nhập riêng cho tiền mặt, ví Xanh SM, MoMo và VietinBank. Số dư mỗi ví sau đó được tính từ các giao dịch và điều chỉnh; chuyển tiền giữa các ví không làm tăng/giảm tổng. Mỗi lần đối chiếu lưu tổng thực tế cùng số dư từng ví và ghi chú; nếu có chênh lệch, app cũng tạo giao dịch điều chỉnh tương ứng.

“Tổng hiện có” là tổng số dư các ví. “Tổng sẽ có” chỉ cộng thêm các khoản người khác dự kiến trả, chưa tính vào tiền hiện có; chạm vào thẻ này để xem chi tiết từng ví và từng khoản sẽ thu. Khoản phải trả được nhóm theo tháng và ngày đến hạn; các khoản cùng hạn dùng chung một kịch bản dự đoán để tránh lặp thông tin. Mức cần để dành mỗi ngày được chia cho toàn bộ số ngày còn lại tính từ hôm nay và có tính các khoản thu đã hẹn trước hạn ở kịch bản dự kiến. Trong **Kế hoạch → Lịch sử mục tiêu trả nợ**, bấm **Lưu dự đoán hôm nay** sau khi cập nhật thu chi; chọn tháng và ngày đến hạn để xem từng lần lưu, số dư lúc đó, số còn thiếu và cả hai mục tiêu/ngày: với tiền đang có và nếu thu được khoản đã hẹn. Phần tổng quan hiển thị nhanh lần lưu gần nhất; lịch sử đầy đủ nằm trong Kế hoạch. Phần tổng kết 7 ngày so sánh thu ròng gần đây với mục tiêu/ngày đến hạn gần nhất. Các khoản nợ không bị trừ khỏi số dư ví trước khi thực sự trả. Đến ngày dự kiến hoặc khi đã quá hạn, app nhắc xác nhận; chọn “Chưa” vẫn giữ khoản trong danh sách và có thể đánh dấu hoàn tất sau. Xác nhận đã trả/đã thu chỉ đóng khoản nhắc; ghi giao dịch hoặc đối chiếu ví riêng để cập nhật số dư. Ngày hiển thị theo định dạng ngày/tháng/năm. Tip được theo dõi riêng theo ngày và tháng.

Lịch sử đối chiếu số dư nằm trong **Thống kê → Lịch sử đối chiếu số dư**. Chọn tháng để xem lại từng lần lưu, tổng tiền và số dư tiền mặt, ví Xanh SM, MoMo, VietinBank; mỗi tháng hiển thị đầy đủ các lần lưu của tháng đó.

Khoản phải trả và khoản sẽ thu có thể lặp hằng ngày, hằng tuần, hằng tháng hoặc hằng năm. Có thể đặt ngày kết thúc; nếu bỏ trống, ứng dụng tạo lịch trong 12 tháng tới. Ngày 29–31 của lịch tháng được lùi về ngày cuối tháng ngắn hơn. Sửa hoặc bỏ một kỳ chỉ ảnh hưởng kỳ đó; xác nhận đã trả/đã thu cũng không đóng các kỳ khác.
