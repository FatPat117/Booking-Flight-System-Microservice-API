# Danh sách migration đến Day 55

Thư mục: `api/src/postgres/migrations/` (database `booking_db`) và
`services/identity/src/migrations/` (database `identity_db`). Tên file = timestamp + tên lớp.

## `booking_db` — 31 migration

| # | Migration | Day | Làm gì | Điểm hay / lý do |
|---|---|---|---|---|
| 1 | `CreateFlights` | 36 | Bảng `flights`, ngày giờ `TIMESTAMPTZ`, CHECK đến sau đi, `UNIQUE (flight_number, departure_at)` | Dịch từ SQLite: TEXT → TIMESTAMPTZ. `duplicate` của repository dựa vào UNIQUE này |
| 2 | `CreateOutbox` | 37 | Bảng `outbox`, payload `jsonb`, partial index `WHERE published_at IS NULL` | Index phục vụ đúng câu poll của relay; nhỏ dần khi publish |
| 3 | `CreateAuditLogs` | 38 | Bảng `audit_logs`, metadata `jsonb` | CHECK cố ý **lỏng** (chỉ `length > 0`) vì danh sách action tăng theo feature; type TypeScript là rào chắn thật. Không index vì chưa có query đọc |
| 4 | `CreateBookings` | 39 | Bảng `bookings`, FK tới flights (NO ACTION), CHECK status `active/cancelled`, `idx_bookings_flight_id` | NO ACTION: chặn xoá thay vì cascade mất lịch sử. Postgres thực thi FK (SQLite trước đó thì không) |
| 5 | `AddBookingOwner` | 44 | Expand: `owner_account_id` nullable + `idx_bookings_owner_created` | **Không FK** sang accounts: khác database. Index khớp đúng query "booking của tôi, mới nhất trước" |
| 6 | `RequireBookingOwner` | 44 | Contract: `NOT NULL` | Từ chối nếu còn booking không chủ, không xoá |
| 7 | `CreateAirportsAndAircraft` | 45 | `airports` (uuid + `UNIQUE code`), `aircraft` (`UNIQUE registration`), `seats` (PK `aircraft_id, row, letter`) | PK của seats chính là BR-REF-03 (không trùng vị trí) do DB thực thi |
| 8 | `ExpandFlightReferences` | 46 | Thêm `origin_airport_id`, `destination_airport_id`, `aircraft_id`, `status` (nullable) | Migration đầu tiên chạy transaction riêng |
| 9 | `BackfillFlightReferences` | 46 | Ghép sân bay theo `upper(code)`; chuyến cũ → `OPEN` | Máy bay **không** backfill — không đoán được, để người quyết |
| 10 | `ContractFlightReferences` | 46 | `NOT NULL`, FK, CHECK; xoá cột text `origin/destination` | Từ chối kèm danh sách chuyến thiếu tham chiếu |
| 11 | `AddAircraftScheduleExclusion` | 46 | `btree_gist`, hàm `IMMUTABLE flight_aircraft_occupancy()`, `EXCL_flights_aircraft_schedule` | Extension *trusted* nên role thường tạo được. `IMMUTABLE` chỉ đúng khi interval tính bằng phút |
| 12 | `CreateFlightSeats` | 47 | Bảng `flight_seats` (bản **copy** ghế), `UQ_flight_seats_booking_id`, FK deferred, partial index `idx_flight_seats_available` | FK `DEFERRABLE INITIALLY DEFERRED` cho phép giữ ghế trước khi insert booking |
| 13 | `BackfillFlightSeats` | 47 | Sinh ghế cho chuyến cũ; ghép booking cũ nhất với ghế trước nhất | Quy tắc xác định → chạy lại cho cùng kết quả |
| 14 | `ContractFlightSeats` | 47 | Xoá `flights.available_seats` | Đối soát bộ đếm cũ vs số đếm mới **lần cuối** trước khi xoá; từ chối nếu booking không có ghế |
| 15 | `MoveBookingsToLifecycle` | 48A | `active → CONFIRMED`, `cancelled → CANCELLED`; CHECK `HELD/CONFIRMED/CANCELLED/EXPIRED`; `hold_expires_at` + `CHK_bookings_hold_expiry` | Booking cũ thành CONFIRMED (không phải HELD) để job hết hạn 48B không nhả ghế của họ |
| 16 | `AddBookingReference` | 48A | Cột `reference`, `UQ` trước, backfill từng dòng, rồi `NOT NULL` + CHECK định dạng | Ngẫu nhiên từ byte 0–5 của `gen_random_uuid()` `% 32` (đều vì 256 chia hết 32), không cần pgcrypto; UQ có trước để bug vòng lặp làm fail migration |
| 17 | `CreateBookingPassengers` | 48A | Bảng `booking_passengers` (vị trí 1–9, tên, bản sao ghế); backfill mỗi booking cũ thành 1 hành khách | Phải chạy trước #19 (join dựa vào "một ghế mỗi booking") |
| 18 | `ContractBookingPassengers` | 48A | Đối soát rồi xoá `bookings.passenger_name` | Từ chối booking CONFIRMED lệch ghế/hành khách, booking CANCELLED còn giữ ghế |
| 19 | `AllowHeldSeats` | 48A | Status ghế thêm `HELD`; xoá `UQ_flight_seats_booking_id`; thêm partial index `idx_flight_seats_booking_id` | Index thay thế cái UQ từng cho "miễn phí" — cancel và job hết hạn tìm ghế theo `booking_id` |
| 20 | `AddBookingHoldExpiryIndex` | 48B | Partial index `idx_bookings_held_expiry` trên `(hold_expires_at, id) WHERE status = 'HELD'` | Chỉ chứa hold đang mở (nhỏ, bảng thì lớn mãi). Có `id` để khớp `ORDER BY hold_expires_at, id` → đọc theo thứ tự, dừng ở `LIMIT`, không Sort (chỉ `hold_expires_at` → Incremental Sort). Đo 100 000 booking: 104 buffer / 0,06 ms so với 2 990 / 8 ms. `CREATE INDEX` thường (chặn ghi lúc tạo) — bảng lớn đang chạy thì cần `CONCURRENTLY`, không chạy được trong transaction của migration |
| 21 | `CreateFlightFares` | 49A | Bảng `flight_fares`: PK `(flight_id, fare_class)`, `amount_vnd bigint`, CHECK `> 0` và `<= 2^53 − 1`, CHECK hạng | Một dòng mỗi hạng (không phải cột `economy_price`/`business_price`): không cột NULL cho máy bay chỉ có phổ thông, thêm hạng không đổi schema. Trần 2^53 − 1 vì JS `number` chỉ đúng tới đó — số lớn hơn lưu được nhưng làm chuyến không đọc được |
| 22 | `BackfillFlightFares` | 49A | Chuyến `VND` có ghế ECONOMY → giá ECONOMY = `price_in_cents` **giữ nguyên** | `price_in_cents` vốn đã là đồng (tên cột sai). **Không** đoán giá BUSINESS, **không** tỷ giá USD trong migration |
| 23 | `ContractFlightFares` | 49A | Kiểm BR-FLT-09 rồi xoá `price_in_cents`, `currency` và 2 CHECK | Từ chối kèm danh sách + HINT khi hạng có ghế mà thiếu giá, hoặc có giá mà không có ghế. Thử trên dev: lần 1 từ chối VN902 (thiếu BUSINESS) và VN903 (USD); đặt giá bằng psql; thêm cố ý một giá thừa → lần 2 từ chối đúng nó; lần 3 qua. `down` mất dữ liệu (chỉ giữ một giá) và ghi rõ |
| 24 | `AddPassengerFareSnapshot` | 49A | `booking_passengers.fare_class`, `price_vnd`; backfill theo **vị trí ghế** trên chuyến + giá **lúc chạy migration**; CHECK ghế/hạng/giá cùng NULL, giá > 0, ≤ 2^53 − 1 | Tìm ghế theo vị trí (không theo `booking_id`) để booking đã huỷ/hết hạn cũng có giá. Từ chối hành khách có ghế mà không ra giá (ghế không thuộc chuyến) |
| 25 | `CreatePayments` | 49B | Bảng `payments` (5 trạng thái, `amount_vnd bigint` ≤ 2^53 − 1); CHECK: đã trừ tiền thì phải có `provider_reference`, `FAILED` phải có `failure_reason`; partial unique `(booking_id) WHERE status = 'SUCCEEDED'` và `… = 'PROCESSING'` | Dòng `PROCESSING` ghi ở pha 1, **trước** khi gọi gateway → request lặp, restart, đối soát đều thấy "đã bắt đầu". Partial index `SUCCEEDED` = BR-PAY-05 do **DB** giữ, không phải do key. Index `PROCESSING` làm trọng tài cho `ON CONFLICT … WHERE` (không `23505`) |
| 26 | `CreateIdempotencyKeys` | 49B | Bảng `idempotency_keys`, PK `(account_id, operation, key)`, fingerprint, `IN_PROGRESS`/`COMPLETED`, `response_status` + `response_body json`, `payment_id` FK; CHECK `COMPLETED ⇔ có response`; index `created_at` | Key thuộc về account (Day 44). `response_body` là **`json`** chứ không `jsonb`: `jsonb` sắp lại key nên câu trả lời phát lại không giống từng byte (e2e phát hiện, sửa trước khi commit). Index `created_at` cho việc dọn key > 24 h (49C) |
| 27 | `AddPaymentReconciliation` | 49C | `payments`: `payment_method_token`, `attempts`, `next_attempt_at`; trạng thái `REFUND_FAILED`; CHECK token có **đúng khi** `PROCESSING`, `next_attempt_at` có **đúng khi** `PROCESSING`/`REFUND_PENDING`; partial index `IDX_payments_due (next_attempt_at, id)`; `UQ_idempotency_keys_payment_id` | Token chỉ giữ khi cần charge lại, rời `PROCESSING` là xoá (CHECK bắt buộc). Một cột `next_attempt_at` = ngưỡng tuổi + lease + backoff. Unique theo `payment_id` để pha 3 (cả job) tìm key theo payment. **Từ chối kèm danh sách** nếu còn payment `PROCESSING` cũ — không có token để charge lại, bịa token là trừ tiền bằng phương thức không ai chọn |
| 28 | `AddFlightSearchIndex` | 51 | Index `idx_flights_route_departure (origin_airport_id, destination_airport_id, departure_at)` | Phục vụ tìm kiếm: hai cột so bằng đứng trước, cột khoảng thời gian đứng cuối. Đo trên 20 400 chuyến / 3,9 triệu ghế: SGN→HAN 3 ngày 10,7 ms (quét cả bảng) → 4,8 ms; index chỉ `(departure_at)` nhanh ngang trên dữ liệu này nhưng đọc mọi tuyến trong khoảng giờ rồi bỏ 211–561 dòng, tệ dần khi nhiều tuyến. Kèm index cho FK `origin_airport_id` (trước đó không có). `CREATE INDEX` thường — bảng lớn đang chạy thì `CONCURRENTLY` |
| 29 | `AddBookingCancellationReason` | 52 | Cột `bookings.cancellation_reason` (`CUSTOMER` / `AIRLINE`); booking `CANCELLED` có sẵn được gán `CUSTOMER`; CHECK giá trị hợp lệ và CHECK `(status = 'CANCELLED') = (cancellation_reason IS NOT NULL)` | Lý do huỷ là **dữ liệu** quyết định luật (mốc 24 h chỉ cho khách), nằm trong audit, event, báo cáo. Backfill suy ra chắc chắn: trước Day 52 chỉ chủ booking huỷ được. **Một** migration chứ không expand/contract: api chạy một instance và tự chạy migration lúc khởi động; deploy cuốn chiếu thì instance cũ (không ghi cột) sẽ vỡ ở CHECK thứ hai → khi đó phải tách CHECK sang migration sau |
| 30 | `AddFlightCascadeCompletedAt` | 53 | Cột `flights.cascade_completed_at`; CHECK chỉ chuyến `CANCELLED` mới được đánh dấu; backfill chuyến đã huỷ không còn booking sống; partial index `idx_flights_cascade_pending` trên chuyến đã huỷ **chưa** xong | Câu claim của job dây chuyền từng đọc booking của **mọi** chuyến đã huỷ mỗi lượt, mà chuyến đã huỷ chỉ tăng. Đánh dấu "xong" là vĩnh viễn vì chuyến huỷ không có booking sống mới. |
| 31 | `AddReportIndexes` | 53 | `idx_audit_logs_target_occurred (target_type, target_id, occurred_at DESC, id DESC)`, `idx_audit_logs_occurred (occurred_at DESC, id DESC)`, `idx_flights_departure (departure_at, id)`; tạo `CONCURRENTLY` với `transaction = false` | Món nợ Day 38: index sinh ra **cùng truy vấn đầu tiên** đọc `audit_logs`, hình dạng lấy từ truy vấn. `CONCURRENTLY` để không chặn ghi audit; lỗi giữa chừng để lại index `INVALID` → drop rồi chạy lại. Đo: 48,8 ms → 0,08 ms. |

Day 55 sửa migration `AddReportIndexes` hiện có. Khi chạy lại `up`, giữ index khớp định nghĩa
và còn hợp lệ, tạo index còn thiếu, drop rồi tạo lại index khớp định nghĩa nhưng `INVALID`. Nếu
cùng tên mà sai định nghĩa, dừng để kiểm tra. Rollback dùng `DROP INDEX CONCURRENTLY` ngoài
transaction và chỉ chạy khi đây là migration mới nhất đã áp dụng. Bài kiểm chứng `up → down → up`
chạy trên `booking_test`. [Quy tắc và đối chứng](../../report-snapshots-and-query-shaped-indexes.md#day-55--resume-and-revert-a-concurrent-index-migration)

## `identity_db` — 2 migration

| Migration | Day | Làm gì |
|---|---|---|
| `CreateUsers` | 31 | Bảng `users`, `UNIQUE(email)`, `password_hash` |
| `AddRoleToUsers` | 34 | Cột `role` (`user` / `admin`), mặc định `user` |

## Hạ tầng database

`docker/postgres-init/00-create-identity-db.sh`, `01-create-booking-db.sh`, `02-create-booking-test-db.sh` (Day 49C: database `booking_test` cho integration test, cùng owner `booking`): superuser trung lập
`postgres` chỉ dùng để khởi tạo; tạo role `identity` và `booking` (`NOSUPERUSER NOCREATEDB
NOCREATEROLE`), mỗi role sở hữu database của mình, `REVOKE CONNECT … FROM PUBLIC`.
