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

Các số tiền được nhập và hiển thị theo nghìn đồng (k): nhập `717` nghĩa là `717k` (717.000 ₫). Dữ liệu được lưu trong bộ nhớ trình duyệt trên thiết bị hiện tại; ứng dụng không gửi số liệu tài chính lên GitHub hay máy chủ khác, nên dữ liệu không tự đồng bộ giữa iPhone và thiết bị khác. Dùng nút sao lưu để tải tệp JSON và nút khôi phục để nhập tệp đó; khôi phục sẽ thay thế dữ liệu hiện có trên thiết bị. Tệp sao lưu phiên bản cũ vẫn được hỗ trợ.

Số dư hiện tại được cập nhật riêng cho tiền mặt, ví Xanh SM, MoMo và VietinBank. Mỗi ngày lưu một ảnh chụp số dư; nếu cập nhật lại trong ngày, bản ghi của ngày đó được thay thế. Các giao dịch thu/chi chỉ phục vụ thống kê theo ngày, tháng và danh mục, tuyệt đối không làm tăng hoặc giảm số dư ví. Vì vậy, hãy cập nhật số dư thực tế riêng sau khi chốt tiền. Khi mở phiên bản mới, số dư đang có được chuyển thành ảnh chụp đầu tiên và giao dịch, khoản nợ, khoản thu, lịch sử dự đoán cũ được giữ lại.

**Tổng hiện có** là tổng số dư mới nhất đã lưu. **Tổng sẽ có** cộng thêm các khoản người khác dự kiến trả; chạm vào thẻ để xem rõ từng ví và từng khoản thu. Khoản phải trả được nhóm theo tháng và ngày đến hạn, các khoản cùng hạn dùng chung một dự đoán cộng dồn. Mỗi hạn hiển thị riêng hai kịch bản: số tiền thiếu nếu chỉ dùng tiền hiện có, và số tiền thiếu nếu nhận được các khoản đã hẹn trước ngày phải trả. Ngày hạn được xem là đến lúc 23:00; số ngày lịch tính cả hôm nay lẫn ngày hạn. Số ngày chạy bằng số ngày lịch trừ những ngày nghỉ đã đánh dấu. Trong **Kế hoạch → Ngày nghỉ dự kiến**, đánh dấu ngày hôm nay hoặc ngày tương lai không chạy Xanh SM; ứng dụng hiển thị cả số ngày lịch và ngày chạy, rồi chia mức cần để dành cho các ngày chạy còn lại. Nếu chưa đánh dấu ngày nghỉ, dự đoán xem mọi ngày còn lại là ngày có thể chạy. Ngày nghỉ chỉ ảnh hưởng dự đoán khoản phải trả, không ảnh hưởng mục tiêu tăng số dư hay thống kê. Nếu không còn ngày chạy trước hạn, ứng dụng báo cần bổ sung ngay. Trong **Kế hoạch → Lịch sử mục tiêu trả nợ**, bấm **Lưu dự đoán hôm nay** để lưu và xem lại tiến độ từng mốc nợ theo tháng. Các khoản nợ không bị trừ khỏi số dư ví trước khi thực sự trả.

Đặt **mục tiêu tăng số dư/ngày** ở Tổng quan. Sau khi lưu số dư mỗi ngày, ứng dụng so sánh tổng số dư mới với lần lưu trước, tính mục tiêu tương ứng với số ngày giữa hai lần lưu, rồi báo đạt/chưa đạt và phần dư/thiếu. Giao dịch thu/chi không được dùng để chấm mục tiêu này. Trong **Thống kê → Lịch sử số dư**, chọn tháng để xem từng ngày, số dư từng ví, biến động và kết quả mục tiêu; Tổng quan cũng so sánh biến động số dư 7 ngày gần nhất. Báo cáo thu và chi theo danh mục được tách riêng, bao gồm các mục như **Chạy Xanh SM**, **Tiền nợ**, **Tiền may mắn**, **Tip**, **Ăn uống**, **Mua đồ** và **Độ xe**.

Đến ngày dự kiến hoặc khi đã quá hạn, ứng dụng nhắc xác nhận đã trả/đã thu. Việc xác nhận chỉ đóng khoản nhắc; để cập nhật tiền thật, hãy cập nhật số dư, còn giao dịch thu/chi chỉ ghi nhận báo cáo. Ngày hiển thị theo định dạng ngày/tháng/năm.

Khoản phải trả và khoản sẽ thu có thể lặp hằng ngày, hằng tuần, hằng tháng hoặc hằng năm. Có thể đặt ngày kết thúc; nếu bỏ trống, ứng dụng tạo lịch trong 12 tháng tới. Ngày 29–31 của lịch tháng được lùi về ngày cuối tháng ngắn hơn. Sửa hoặc bỏ một kỳ chỉ ảnh hưởng kỳ đó; xác nhận đã trả/đã thu cũng không đóng các kỳ khác.
