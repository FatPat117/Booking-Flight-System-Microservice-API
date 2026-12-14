# Phỏng vấn: kiến trúc và thiết kế

### 1. Bạn tổ chức code thế nào? Vì sao?

**Trả lời:** Theo feature (`flights/`, `bookings/`…). Mỗi feature có một **port** (interface, ví
dụ `BookingRepository`) không biết gì về HTTP hay database, một **adapter** Postgres trong thư
mục `postgres/`, và các **use case** viết dạng factory `createCreateBooking(deps)`. Route trong
`app.ts` mỏng: gọi use case, switch trên `outcome`, dịch ra HTTP.
**Vì sao:** đổi storage chỉ cần adapter mới — Day 36–41 tôi chuyển SQLite → Postgres mà không sửa
use case nào.
**Code:** `api/src/bookings/booking-repository.ts`, `api/src/bookings/postgres/`.

### 2. Vì sao trả về discriminated union thay vì throw exception?

**Trả lời:** Kết quả mong đợi (trùng, hết ghế, không tìm thấy) là một phần của nghiệp vụ, caller
**bắt buộc** phải xử lý — TypeScript ép switch đủ case. `throw` chỉ dành cho lỗi không lường trước
(bug, DB chết), được middleware lỗi bắt và trả 500 chung. Có test khẳng định lỗi bất ngờ **không
bị nuốt**.
**Ví dụ:** `CreateBookingResult = created | validation_failed | not-enough-seats | seats-unavailable | unknown-seats | sales-closed | flight-not-found`.

### 3. Dependency Injection làm thế nào? Có dùng container không?

**Trả lời:** DI tay. Một Composition Root duy nhất (`api/src/bootstrap/application.ts`) tạo mọi
hạ tầng và nối vào use case. Không dùng container vì graph còn nhỏ; container (tsyringe) để
phase E khi có bằng chứng cần. Đồng hồ, bộ sinh id, requestId cũng được inject → test xác định.

### 4. Vì sao làm monolith trước rồi mới tách service?

**Trả lời:** Ranh giới service phải được kiểm chứng bằng use case thật. Tách khi domain chưa ổn
định dễ thành distributed monolith. Tôi đã tách hai service có ranh giới rõ (identity,
notifier); Flight/Booking chỉ tách sau khi domain hoàn thiện (ADR-007).

### 5. Khi nào bạn thêm một pattern mới (CQRS, Mediator…)?

**Trả lời:** Khi codebase cho thấy **cơn đau** mà pattern giải quyết, hoặc có lý do phi kỹ thuật
được ghi rõ. Ví dụ: Outbox (Day 24) được thêm sau khi tôi chứng minh dual-write làm mất event lúc
broker chết; CQRS bị dời sang phase E vì ~5 use case chưa đủ bằng chứng. Tôi cũng từng **đảo**
quyết định: Day 22 copy contract giữa service, Day 27 chuyển sang package dùng chung khi số event
× consumer tăng (ADR-002 → 003).

### 6. Thiết kế domain: vì sao trạng thái ghế nằm ở phía Flight mà không ở Booking?

**Trả lời:** Luật "một ghế bán tối đa một lần" là luật của **tồn kho chuyến bay**. Đặt ở
`flight_seats` cho phép giữ nguyên kiểu conditional UPDATE trên một dòng ghế. Booking chỉ giữ bản
sao mã ghế để hiển thị. Khi tách service, Flight service chỉ biết "reservation id" (booking id),
không biết hành khách (Decision 10–11).

### 7. Vì sao không lưu trạng thái `CLOSED`/`DEPARTED` của chuyến bay?

**Trả lời:** Chúng chỉ phụ thuộc thời gian. Lưu thì cần job cập nhật, và job sẽ race với người
đang đặt vé. Tính lúc đọc (`effectiveFlightStatus`) luôn đúng tại mọi thời điểm, không job, không
race (ADR-008). Câu giữ ghế tự kiểm cửa sổ bán vé trong `WHERE`.

### 8. Một quyết định bạn đã thay đổi giữa chừng?

**Trả lời:** Event `booking-created`. Khi thêm trạng thái `HELD` (giữ ghế 15 phút, chưa trả tiền),
tôi không đổi nghĩa event cũ — consumer gửi email "đã xác nhận" sẽ nhận nhầm. Tôi tạo event mới
`booking-held`, giữ consumer cũ để đọc message còn tồn trong queue/DLQ, và dành
`booking-confirmed` cho bước thanh toán.

### 9. Breaking change ở API xử lý sao?

**Trả lời:** Trường cũ bị từ chối **có tên** (`422 UNSUPPORTED_FIELD` kèm "passengerName đã được
thay bằng passengers"), không lặng lẽ bỏ qua — client biết ngay phải sửa gì. Ghi vào README và
Postman.

### 10. Hết hạn: lưu trạng thái hay suy ra khi đọc?

**Trả lời:** Cả hai, tuỳ ai hỏi (Decision 12). Tồn kho ghế do **job** đổi thật, vì suy ra thì mỗi
lần đếm ghế phải join `bookings` và câu giữ ghế phải "cướp" ghế còn ghi `HELD`. Trạng thái booking
thì **suy ra khi đọc** (`HELD` quá hạn hiển thị `EXPIRED`), giống `CLOSED` của chuyến bay. Còn quyết
định (huỷ, thanh toán) **tự kiểm hạn trong `WHERE`**, không tin job. Đánh đổi chấp nhận: sơ đồ ghế
trễ tới ~60 s — ghế vẫn không bán hai lần được.

### 11. Có nên tách read model / CQRS cho tìm kiếm chuyến bay chưa? (Day 51)

**Trả lời:** Đo trước. Sinh 20 400 chuyến, 3,9 triệu ghế, `EXPLAIN (ANALYZE, BUFFERS)`: tuyến đông
nhất, 3 ngày, 2 khách mất 4,8 ms khi đếm ghế trống **trực tiếp** từ `flight_seats`. Phần tốn là đếm
ghế, không phải tìm chuyến; đếm chỉ ghế `AVAILABLE` từ bảng giá giảm buffer 3,6 lần. Một partial
index trên ghế trống theo hạng còn nhanh gấp đôi nữa nhưng **không làm**: nó nằm trên bảng nóng nhất
và chưa có đau. Read model riêng sẽ thêm một đường ghi thứ hai vào mỗi lần giữ/huỷ/hết hạn — chưa có
bằng chứng cần. Bước nhỏ đã làm: tìm kiếm có **port đọc riêng** (`FlightSearch`) với hình dạng dữ
liệu của màn hình, không nhét vào `FlightRepository` — nếu giai đoạn E cần tách, ranh giới đã có.

### 12. Quy trình nhiều bước không có transaction chung thì điều phối thế nào? (Day 52)

**Trả lời:** Bằng **trạng thái lưu trong database**, không bằng message. Huỷ chuyến bay: bước 1 đổi
chuyến sang `CANCELLED`; "chuyến `CANCELLED` còn booking sống" chính là việc còn lại. Job đọc trạng
thái đó mỗi chu kỳ, không cần nhớ gì: crash thì lần chạy sau làm tiếp, hai instance thì `SKIP LOCKED`
tách nhau. Kích hoạt bằng event `flight-cancelled` cũng được, nhưng phải xử lý mỗi event đúng một lần
hiệu quả, mà consumer chưa dedupe theo `eventId`. Đây là bản trong-một-service của Saga: khi tách
service ở giai đoạn F thì cùng hình dạng, nhưng giữa các service bằng message.
**Lý do là dữ liệu:** `cancellation_reason` (`CUSTOMER`/`AIRLINE`) quyết định luật (mốc 24 h), nằm
trong audit, event và báo cáo — không phải một cờ `force` ai cũng truyền được. ADR-011.

### 13. Hệ thống của bạn đã cần CQRS chưa? Lấy gì làm căn cứ? (Day 53)

**Trả lời:** Tôi đo trước khi trả lời.
- **Đo**: mọi truy vấn đọc (tìm kiếm, chi tiết, sơ đồ ghế, booking của tôi, 3 báo cáo) trên 20 400
  chuyến / 3,9 triệu ghế đều có median dưới 12 ms với 1 client, nên hiệu năng **chưa** là lý do.
- **Phía đọc đã tách**: có 2 port đọc riêng (`FlightSearch`, `AdminReports`), mỗi port ra đời đúng
  ngày một truy vấn cần hình dạng riêng. Đó là CQRS ở mức port, chưa cần bus hay store thứ hai.
- **Phía ghi lặp lại**: 11 use case cùng khuôn "transaction + ghi + audit", 5 trong số đó thêm
  outbox; 4 job cùng khuôn "claim `SKIP LOCKED`". Nếu đưa mediator hay pipeline vào thì đó mới là
  lý do có số liệu.
- **Thứ có thể cần read model trước tiên**: việc đếm ghế trong báo cáo (khoảng một heap block mỗi
  ghế).

**Bằng chứng:** bảng bằng chứng trong `.cursor/progress/DAY-53.md`.

### 14. Vì sao chưa bọc mọi command trong transaction behavior? (Day 54)

**Trả lời:** 11 phần ghi không cùng một cấp độ: có use case, lõi dùng chung, method settlement,
job nhiều lô và helper. Đọc từng phần cho 4 ứng viên đơn giản, 6 cần giữ ranh giới/cách gọi và 1
lượt chạy không thể bọc chung. Mặc định handler tự quản lý transaction; đăng ký tường minh mới
được chuyển quyền, và phải bỏ lần mở cũ để tránh lồng transaction. `SettlePayment` trả 402/409 vẫn
cần commit FAILED/REFUND_PENDING cùng audit và response lưu cho key. `CancelFlight` đếm booking
**sau commit**; không được kéo vào chỉ vì muốn một behavior chung.

### 15. Bạn đã chứng minh mediator/Vertical Slice làm code tốt hơn chưa? (Day 54)

**Trả lời:** Chưa triển khai nên chưa thể khẳng định. Tôi đo nền: root 521 dòng/47 factory; 13
commit code chạm trung bình 5,69 thư mục, tối đa 8. Dự án đã có feature folder và hai port đọc,
nên chọn mediator cục bộ nhỏ, slice có chọn lọc, tsyringe cuối E và không thêm read store riêng.
Động cơ học/portfolio được ghi riêng với giả thuyết giảm wiring; chi phí là gián tiếp khi truy
vết handler, kiểm tra registration và quản lý lifetime. ADR-012 là **nháp**, không phải tính năng đã làm.

**Nguồn:** [kế hoạch E](../../../phase-e-plan.md),
[ADR-012](../../../adr/012-behavior-preserving-refactor.md),
[bài học tiếng Anh](../../refactoring-transaction-boundaries.md).
