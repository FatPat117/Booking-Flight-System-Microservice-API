# Ôn tập nhanh Day 1 → Day 55

> Sổ tay tiếng Việt để đọc lại nhanh. Mỗi mục gồm: **vấn đề → cách xử lý → vì sao**, kèm đường dẫn tới code thật.
> Các note tiếng Anh khác trong `docs/learnings/` đi sâu từng chủ đề; file này là bản đồ tổng.
> Cập nhật đến **Day 55** (14/12/2026). R0 đạt trên `bcf8847` với **30/30 lượt API unit**, mỗi lượt **640/640**.
> API integration qua **310/310** trong ba lượt, notifier unit **20/20**, identity unit **12/12** và identity integration **7/7**.
> Xem [báo cáo và số liệu R0](../../../.cursor/progress/evidence/day-55-r0.md).

---

## 0. Hệ thống hiện tại trông như thế nào

```text
npm workspaces
├── packages/contracts      kiểu event dùng chung + parser (flight-created, booking-held, booking-expired, booking-confirmed, booking-created cũ)
├── api                     Express: flights (có giá theo hạng; tìm kiếm keyset + chi tiết theo hạng qua port đọc FlightSearch; huỷ chuyến), airports, aircraft, bookings (chụp giá, huỷ + đổi ghế, lý do huỷ), thanh toán (3 pha + Idempotency-Key, đối soát); outbox relay; job hết hạn giữ ghế, job dây chuyền huỷ chuyến; Postgres booking_db
├── services/identity       register/login, phát JWT (Postgres identity_db)
└── services/flight-notifier  consumer RabbitMQ (log event, DLQ)

Request → observability (requestId) → JWT + role → use case → TransactionRunner
        → repository (Postgres) + AuditRecorder + Outbox  ──relay 5s──► RabbitMQ ──► notifier
```

Quy ước code cốt lõi (nhớ để đọc code nhanh):

| Quy ước | Ý nghĩa |
|---|---|
| Factory function `createX(deps)` | Không dùng class, trừ entity/migration TypeORM và `Error` subclass |
| Discriminated union `{ outcome: ... }` | Kết quả mong đợi là **giá trị trả về**, không phải exception. `throw` chỉ cho lỗi lập trình/hạ tầng |
| Port + adapter | `booking-repository.ts` (interface, không biết HTTP/DB) + `postgres/postgres-booking-repository.ts` |
| Composition Root | Chỉ `api/src/bootstrap/application.ts` được `new`/mở hạ tầng |
| Port I/O luôn `Promise` | Bài học đắt nhất nhóm B: đã phải đổi sync → async **4 lần** |

---

## 1. Dòng thời gian — mỗi ngày một câu

### Giai đoạn A: Nền móng → messaging (Day 1–30)

| Day | Xây gì | Bài học đáng nhớ |
|---|---|---|
| 1 | Express + mảng in-memory | List rỗng trả `200 []`, không phải 404. Server tự sinh UUID + `Location` |
| 2 | Validation tay | Body là `unknown`, gom **mọi** lỗi một lần (422), map field tường minh (không `...req.body`) |
| 3 | `createApp()` tách khỏi `listen()` | Tách vì test bị dính port — có đau mới tách |
| 4 | Error envelope + middleware lỗi | Thứ tự `json → routes → notFound → errorHandler`; 500 không lộ stack |
| 5 | SQLite | Luật trùng chuyển xuống `UNIQUE` của DB |
| 6 | Repository pattern | Repo trả `created \| duplicate`, route mới map ra 409 |
| 7 | Use case `CreateFlight` | Test bằng fake, không Express, không DB |
| 8 | `parseConfig(env)` | Hàm thuần nhận env làm tham số; thiếu → default, **rỗng → lỗi**; fail fast trước khi mở DB |
| 9 | Phân trang | `ORDER BY departure_at, id` — `id` làm tie-breaker để trang ổn định; xoá `findAll` |
| 10 | Logging + requestId | `AsyncLocalStorage`; chỉ tin `x-request-id` của client nếu ≤ 128 ký tự |
| 11 | `/live` vs `/ready` | DB chết không được làm restart process → tách liveness/readiness |
| 12 | API key (sau bị thay bằng JWT) | Chỉ bảo vệ route ghi; key quá ngắn fail lúc khởi động |
| 13 | Audit log | Chỉ audit thành công; inject `generateId/getCurrentTime/getRequestId` để test xác định |
| 14 | `TransactionRunner` | Validate **ngoài** transaction cho transaction ngắn; test rollback khi audit lỗi |
| 15 | Migration có tracking | `CREATE TABLE IF NOT EXISTS` không sửa được schema cũ |
| 16 | Composition Root (DI tay) | Sửa đau wiring **trước khi** thêm job/broker |
| 17 | Job in-process | Không cần RabbitMQ để "chạy mỗi N ms"; close: dừng job **rồi** đóng DB |
| 18 | Docker multi-stage, non-root | HEALTHCHECK dùng `/live`; `node` là PID 1 để nhận SIGTERM |
| 19 | docker-compose | Dựng hạ tầng trước, code client sau — tránh lỗi mơ hồ |
| 20 | Producer RabbitMQ | Chấp nhận có ý thức lỗ hổng dual-write (sửa Day 24) |
| 21 | Consumer ack/nack tay | `requeue:false` chống poison message lặp vô hạn |
| 22 | Tách `flight-notifier` | Liệt kê rõ service **cần** gì và **không cần** gì |
| 23 | Dead Letter Queue | Không đổi được argument của queue tại chỗ → `PRECONDITION_FAILED` |
| 24 | **Outbox** | DLQ chỉ cứu message đã tới queue; outbox cứu chặng đầu (broker chết lúc publish) |
| 25 | `eventId` = id dòng outbox | Thêm vào contract sớm khi còn rẻ; dedupe để sau |
| 26 | Booking + **OCC** | `UPDATE ... WHERE available_seats > 0` — một câu lệnh, không read-then-write |
| 27 | Package contracts dùng chung | Đảo quyết định Day 22 khi bằng chứng thay đổi (ADR-002 → 003) |
| 28 | Cancel booking | OCC ngược: `WHERE status='active'`; huỷ lần 2 → 409 (không phải 204) |
| 29 | `correlationId` | `requestId ?? eventId`; eventId = 1 message, correlationId = 1 luồng nghiệp vụ |
| 30 | ADR 001–004 | Giữ ADR bị thay thế, không viết lại lịch sử |

### Giai đoạn B: Identity + Postgres (Day 31–42B)

| Day | Xây gì | Bài học đáng nhớ |
|---|---|---|
| 31 | Identity service + register | Race đăng ký trùng: app check không đủ → `UNIQUE(email)` + bắt `23505` |
| 32 | JWT login | Sai email và sai password trả **cùng một body 401** (chống dò email). JWT chỉ ký, không mã hoá |
| 33 | `verifyJwt` trên api | Thử cơ chế trên route probe `/api/whoami` trước khi áp vào route thật |
| 34 | Role `admin` | 401 = không biết bạn là ai, 403 = biết nhưng không được phép. Đóng mass-assignment bằng cấu trúc (repo không có tham số role) |
| 35 | Kế hoạch SQLite → Postgres | Phát hiện: 4 bảng chung một ranh giới transaction → không thể cutover từng bảng |
| 36 | Postgres flight repo | **Test biến mất im lặng**: `sh` không có globstar, `tests/**/*.test.ts` bỏ sót 23 file |
| 37 | Transaction context (ALS) | Repo resolve `getRepository()` lúc tạo **không bao giờ tham gia transaction** — chỉ test rollback chéo bắt được |
| 38 | Audit trên Postgres | **COMMIT trên transaction đã lỗi không throw** — Postgres âm thầm ROLLBACK |
| 39 | Booking repo + race test thật | Counter-proof: read-check-sleep-update → 20/20 "thành công" trên 5 ghế (lost update) |
| 40 | Cutover toàn bộ | Test chạy bằng superuser đã che lỗi quyền; `down -v` xoá volume dưới process dev đang chạy |
| 41 | Xoá SQLite, chiến lược test | Fake + contract test; dự đoán số test `186 − 34 + 7 = 159` → chạy ra đúng 159 |
| 42 | Bỏ superuser cho identity | Identity là superuser suốt 9 ngày không ai biết; thêm test "not superuser" |
| 42B | Reset roadmap | Domain trước CQRS (ADR-007): ~5 use case chưa phải bằng chứng cần CQRS |

### Giai đoạn D: Domain đầy đủ trong `api` (Day 43–53, nhìn lại Day 54)

| Day | Xây gì | Bài học đáng nhớ |
|---|---|---|
| 43 | Scope + domain model (chỉ docs) | 30 business rule có mã (BR-*), lifecycle, thứ tự 10 bước của phase D |
| 44 | Chủ sở hữu booking (BOLA) | Scope nằm **trong query**, kể cả query phụ chỉ để chọn lỗi |
| 45 | Airport, aircraft, seat layout | Chặn khuếch đại đầu vào: kiểm giới hạn **trước** khi expand |
| 46 | Flight tham chiếu + lifecycle | Status dẫn xuất từ đồng hồ; exclusion constraint; deadlock `40P01` khi insert đồng thời |
| 47 | Tồn kho ghế mỗi chuyến | `SKIP LOCKED`; đếm ghế lúc đọc; FK deferred |
| 48A | Nhiều hành khách + mã đặt chỗ | Giữ ghế tất cả-hoặc-không trong 1 câu lệnh; thứ tự khoá toàn cục |
| 48B | Job hết hạn giữ ghế | Job trả ghế, đọc thì suy ra `EXPIRED`, quyết định tự kiểm hạn; biên `<=`/`>` bổ sung chính xác; nhả ghế cũng theo thứ tự khoá |
| 49A | Giá vé: `Money`, giá theo hạng, chụp giá lúc giữ ghế | Tiền là số nguyên đồng (không ×100); `bigint` về JS là **chuỗi**; câu giữ ghế đọc giá `FOR SHARE`; CTE không ai đọc thì **không chạy** (không khoá) |
| 49B | Thanh toán giả lập + Idempotency-Key, `HELD → CONFIRMED` | Gọi gateway **ngoài** transaction (3 pha); thua race thì **ghi `REFUND_PENDING` rồi mới hoàn tiền**; key claim bằng `ON CONFLICT DO NOTHING`; `jsonb` **đổi thứ tự key** → lưu response bằng `json` |
| 49C | Lỗi thanh toán: kết quả không rõ, đối soát, dọn key; DB test riêng | Ba kết quả: thành công / từ chối / **không rõ** — không rõ thì **không bao giờ** `FAILED`, trả `202`; job đối soát **charge lại cùng `paymentId`**; `next_attempt_at` = ngưỡng tuổi + lease + backoff; một pha 3 dùng chung; refund chỉ ở job, 5 lần rồi `REFUND_FAILED`; test chạy trên `booking_test` có hàng rào |
| 50 | Huỷ trong 24 h + hoàn tiền; đổi ghế | Mốc `departure_at − 24h > now` trong câu huỷ (đúng 24 h là đóng); huỷ đã trả tiền → `SUCCEEDED → REFUND_PENDING` **cùng transaction**, job đối soát hoàn; đổi ghế `PUT` "đặt thành X" (idempotent tự nhiên), khoá **hai ghế theo (row, letter)**; race test lộ lỗi **snapshot của câu lệnh** trong câu huỷ cũ; hàm bất biến toàn cục được chứng minh bắt dữ liệu hỏng |
| 51 | Tìm chuyến bay + chi tiết theo hạng | "Ngày bay" là **ngày địa phương của sân bay đi**, đổi thành khoảng UTC **từ tham số** (cột để trần → dùng được index); "còn N chỗ" = N ghế **trong một hạng**, giữ ghế tự động phải có `fareClass`; **keyset** thay OFFSET (OFFSET bỏ sót một chuyến khi dữ liệu đổi giữa hai trang — đo được); đo trên 20 400 chuyến / 3,9 triệu ghế: đếm trực tiếp 4,8 ms, **chưa cần read model**; **differential test** với bộ lọc ngây thơ, 50 seed |
| 52 | Huỷ chuyến bay dây chuyền | Request admin **chỉ đổi dòng chuyến bay** (vài ms); job điều khiển bởi **trạng thái** huỷ từng booking một transaction, `SKIP LOCKED`, dùng lại **lõi huỷ** với lý do `AIRLINE` (lý do là **dữ liệu**, không phải cờ `force`); `confirmHold` khoá chia sẻ chuyến, thua khi chuyến đã huỷ; **giả thuyết deadlock Day 47 đúng với phương án A** (đối chứng 3/3 `40P01`), phương án B 0; đo: giữ dòng chuyến 3–8 ms vs 536–601 ms; phát hiện câu giữ ghế mới **chen trước** `UPDATE` đang chờ |
| 53 | Báo cáo admin chỉ đọc (bước 10, **giai đoạn D xong**) | Port đọc thứ hai `AdminReports`: manifest (chỉ `CONFIRMED`, 4 trường, **xem là ghi audit**), tỷ lệ lấp đầy theo ngày địa phương, audit log có lọc bắt buộc. Báo cáo nhiều câu chạy trong **`REPEATABLE READ READ ONLY`** (race test: READ COMMITTED cho "3 ghế bán / 1 hành khách"). Index audit **sinh ra cùng truy vấn**, tạo `CONCURRENTLY`. Bảng bằng chứng phía đọc cho Day 54: mọi truy vấn < 12 ms, chỗ lặp nằm ở phía ghi. |

---

### Day 54 — Nhìn lại và chuẩn bị E

| Day | Việc hoàn tất | Bài học đáng nhớ |
|---|---|---|
| 54 | Retrospective năm mục, bằng chứng và kế hoạch E, ADR-012 nháp | 11 phần ghi: 4 ứng viên đơn giản / 6 cần giữ ranh giới / 1 lượt chạy không thể bọc chung; trung bình 5,69 thư mục/commit code, root 521 dòng và 47 factory. Golden trước refactor; transaction đăng ký tường minh; 402/409 có thể cần commit; E chưa được triển khai và chờ sửa baseline |

Chi tiết: [DAY-54](../../../.cursor/progress/DAY-54.md), [kế hoạch E](../../phase-e-plan.md),
[bài học tiếng Anh](../refactoring-transaction-boundaries.md).

### Day 55 — Sửa baseline trước E

| Day | Việc hoàn tất | Bài học đáng nhớ |
|---|---|---|
| 55 | Phục hồi và rollback index `CONCURRENTLY`; sửa test simulator và fixture HTTP; chứng nhận R0 | Kiểm tra `indisvalid` cùng định nghĩa index. Lỗi lặp đều thì đối chiếu commit và chạy riêng file, lỗi chập chờn thì so sánh nhiều lượt chạy riêng/cả bộ. Dùng đối chứng để chứng minh nguyên nhân. API unit từ 0/30 lượt xanh ở Day 54 lên 30/30 ở R0. |

Hai thí nghiệm đáng nhớ trong [bài học gỡ lỗi](../debugging-test-failures.md). Timer có `unref()`
để event loop kết thúc khi Promise vẫn chờ, nên test simulator tự điều khiển tín hiệu abort.
Với lỗi HTTP, cùng request đổi từ `422` thành `404` khi một listener IPv4 khác nhận request.
Fixture mới bind trực tiếp `127.0.0.1` và đóng server bằng `t.after`.

## 2. Những phần xử lý hay — theo chủ đề

### 2.1 HTTP & validation

- **Body là `unknown`, validate ra `ValidationResult<T>`**, gom hết lỗi → client sửa một lần. `api/src/validation.ts`, `*-validation.ts`.
- **Kiểm kích thước trước khi xử lý từng phần tử** (Day 45, 48A): mảng 100.000 cabin hay 10.000 hành khách chỉ tốn **một phép so sánh**, trả đúng một lỗi. `aircraft/seat-layout.ts`, `bookings/booking-validation.ts`.
- **Từ chối trường cũ có tên** thay vì lặng lẽ bỏ qua: `availableSeats` (Day 46), `passengerName` (Day 48A) → `422 UNSUPPORTED_FIELD` kèm chỉ dẫn.
- **Luật nghiệp vụ thành kiểu dữ liệu**: `CreateBookingInput = { seatSelection: "auto" } | { seatSelection: "chosen" }` → use case **không thể** nhận request trộn (BR-BOOK-09).
- **ID sai định dạng → 404** qua `isUuid()`, không để Postgres ném `22P02` thành 500.
- **Mã lỗi đúng nghĩa**: 409 = hợp lệ nhưng xung đột trạng thái; 422 = dữ liệu sai; `UNKNOWN_SEAT` (422, ghế không tồn tại) khác `SEATS_UNAVAILABLE` (409, ghế bị giữ).

### 2.2 Kiến trúc code

- **Repository không biết HTTP**: trả `outcome`, route mới dịch ra status (Day 6).
- **Use case nhận dependency qua một object**, kể cả đồng hồ và bộ sinh id → test xác định (Day 13).
- `**AsyncLocalStorage**` dùng 3 lần: requestId (Day 10), user đã xác thực (Day 33), **transaction hiện tại** (Day 37) — để repository tự tham gia transaction mà port không lộ kiểu TypeORM. `api/src/postgres/transaction-context.ts`.
- **Mapping entity ↔ domain** nằm riêng trong adapter (`mapFlight`, `mapBooking`): domain chỉ thấy ISO string, không thấy `Date`/snake_case.

### 2.3 Transaction & bẫy Postgres

- **Lỗi DB bị bắt bên trong transaction phải kết thúc công việc của transaction đó** (ADR-004 phụ lục Day 38): sau một câu lỗi, mọi câu sau báo "transaction is aborted", còn COMMIT thì âm thầm thành ROLLBACK.
- **Dùng `ON CONFLICT DO NOTHING RETURNING id` thay vì bắt `23505`** khi cần tiếp tục transaction (mã đặt chỗ, Day 48A): kết quả rỗng = trùng → sinh lại, ghế đã giữ vẫn còn.
- **TypeORM không chặn transaction lồng nhau** → tự viết `NestedTransactionError` (Day 37).
- `**.returning()` của TypeORM nhận tên property** (`flightId`), truyền tên cột thì nó lặng lẽ bỏ RETURNING (Day 39).
- **Sargable: biến đổi tham số, không biến đổi cột** (Day 51): `(departure_at AT TIME ZONE tz)::date = $1` đúng nhưng tính cho mọi dòng, mất index; `departure_at >= ($1::timestamp AT TIME ZONE tz) AND < (($2 + 1)::timestamp AT TIME ZONE tz)` dùng index `(origin, destination, departure_at)`. Ngày địa phương không phải lúc nào cũng 24 h (London: 23 / 25 h).
- **Rà soát snapshot** (Day 51): câu nào vừa có thể chờ khoá **vừa** tìm dòng theo khoá ngoại sau đó thì cần khoá trước bằng câu riêng, **hoặc** một bất biến giữ tập dòng không đổi — kèm test. `confirmHold`/`expireDueHolds` dựa vào "ghế của booking `HELD` không đổi"; test đối chứng cho thấy nếu bỏ luật đó thì sai.
- **FK `DEFERRABLE INITIALLY DEFERRED`** (Day 47): giữ ghế trỏ tới booking id **trước** khi insert booking → giữ ghế thất bại thì không có gì để hoàn tác. Ngoài transaction, FK được kiểm cuối câu lệnh.

### 2.4 Concurrency — phần quan trọng nhất

| Kỹ thuật                                     | Dùng khi                                                        | Ở đâu                                                      |
| -------------------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------- |
| **OCC: `UPDATE ... WHERE <điều kiện>`**      | Chuyển trạng thái **một dòng** (huỷ booking, mở chuyến)         | `cancel`, `changeStatus`                                   |
| **Compare-and-set** `AND status = :expected` | Thay đổi trạng thái có thể bị tranh                             | Day 46 `open-flight` (bỏ đi → 10 chuyến cùng mở thay vì 1) |
| `**UNIQUE` / exclusion constraint**          | Luật giữa **nhiều dòng** (trùng email, lịch máy bay chồng nhau) | `EXCL_flights_aircraft_schedule` (GiST + `btree_gist`)     |
| `**FOR UPDATE SKIP LOCKED**`                 | Chọn 1 trong nhiều tài nguyên **thay thế được**                 | Giữ ghế tự động                                            |
| **Chờ khoá + thứ tự khoá toàn cục**          | Tài nguyên khách **đã chọn đích danh**                          | Giữ ghế chỉ định: `ORDER BY row, letter FOR UPDATE`        |
| `**FOR SHARE OF flight**`                    | Đọc điều kiện ở dòng khác mà không cho nó đổi                   | Cửa sổ bán vé lúc giữ ghế                                  |
| **`FOR SHARE` dòng giá trong cùng câu**      | Chụp một giá trị ở bảng khác đúng lúc quyết định               | Day 49A: CTE `fares` trong câu giữ ghế                      |
| **Partial unique index + `ON CONFLICT … WHERE`** | "Tối đa một dòng ở trạng thái X" cho mỗi cha                | Day 49B: một `PROCESSING`, một `SUCCEEDED` mỗi booking      |
| **Idempotency-Key claim**                    | Cùng một request gửi lặp lại                                    | Day 49B: `idempotency_keys`, claim thứ hai **chờ** claim đầu |
| **Lease trong cột thời gian + `SKIP LOCKED`** | Job nhiều instance mà phải gọi ra ngoài **ngoài** transaction   | Day 49C: claim đẩy `next_attempt_at` lên rồi commit; không lease → **30 lời gọi trùng** / 30 payment |

Những điều **đo được** (không đoán):

- Day 39: read-then-write ngây thơ → 20/20 "đặt được" trên 5 ghế, cuối cùng còn 4 (lost update).
- Day 47: bỏ `SKIP LOCKED` **không** gây báo hết ghế sai trên Postgres (LockRows nằm dưới Limit, dòng fail re-check bị bỏ và thử dòng kế) — cái giá là **xếp hàng** (C2: `lock_timeout`).
- Day 48A C3: không khoá dòng nào (OCC thuần) → **15–16/20 báo hết ghế sai** dù còn 30 ghế. Từ chối sai là đặc tính của OCC.
- Day 46: insert chồng lấn đồng thời trên exclusion constraint → `40P01` (deadlock), không phải `23P01` → map thành 409, chỉ an toàn vì insert là câu ghi **đầu tiên**.
- Day 48A: khoá theo thứ tự request → deadlock **98/100** vòng không cần barrier. "Race hiếm" là sai.

Hai bẫy khi giữ **nhiều** dòng (Day 48A):

1. **Commit một nửa**: phán quyết (đủ ghế chưa?) phải nằm **trong `WHERE` của chính câu UPDATE** (`WHERE enough.ok`), không phải kiểm sau.
2. **Deadlock**: mọi câu khoá nhiều ghế phải khoá theo **(row, letter)**. Mutation bỏ `ORDER BY` vẫn xanh vì plan *tình cờ* sort — **plan không phải lời hứa, `ORDER BY` mới là**.

Hết hạn giữ ghế (Day 48B) — ba câu hỏi "hold này hết chưa?", ba cách trả lời:

| Ai hỏi | Cách | Vì sao |
|---|---|---|
| Tồn kho ghế | **Job** 60 s, lô 50, tối đa 20 lô, `SKIP LOCKED` | Suy ra khi đọc thì mỗi lần đếm ghế phải join `bookings`, và câu giữ ghế phải "cướp" ghế còn ghi `HELD` |
| Hiển thị | **Suy ra khi đọc** (`withEffectiveStatus`) | Chủ booking không bao giờ thấy hold đã hết, kể cả trước khi job chạy |
| Quyết định (huỷ, thanh toán) | **Kiểm hạn trong chính `WHERE`** (`hold_expires_at > $now`) | Kết quả chỉ phụ thuộc đồng hồ, không phụ thuộc job đã chạy chưa |

- **Biên bổ sung** (BR-BOOK-10): hết hạn `<= now`, còn hiệu lực `> now`. Test **đúng tại thời điểm hạn** và trước 1 ms — test cách xa 1 phút không phân biệt được `<` với `<=`.
- **Huỷ vs hết hạn cùng lúc**: hai điều kiện loại trừ nhau + row lock → mỗi booking đúng **một** kết thúc. Đồng hồ lệch vài ms thì người ghi sau re-check `status = 'HELD'` và không khớp.
- **Nhả ghế cũng phải theo thứ tự khoá**: giữ ghế chỉ định khoá ghế **bất kể trạng thái**; huỷ cũ nhả bằng `UPDATE … WHERE booking_id` (thứ tự quét) → có thể vòng chờ. Giờ khoá trước `ORDER BY flight_id, row, letter FOR UPDATE` rồi mới update (`releaseSeatsOf`, dùng chung).
- Đo: 4 sweeper song song ~250 ms, có batch chạy chồng nhau; bỏ `SKIP LOCKED` vẫn đúng nhưng **xếp hàng** ~910 ms, 0 batch chồng. Nhả ghế ngược thứ tự + cổng khoá 12A → deadlock **5/5**; code thật → 0.

Chụp giá lúc giữ ghế (Day 49A, Decision 13):

- **Giá nằm trên từng hành khách** (`fare_class`, `price_vnd`), tổng booking **suy ra** khi đọc (`bookingTotal`) — giá không bao giờ đổi sau khi giữ, lưu tổng chỉ thêm một bản sao có thể lệch.
- **Đọc giá trong chính câu giữ ghế, `FOR SHARE`**: đổi giá (`UPDATE flight_fares`) phải chờ hold đang chạy; hold gặp lần đổi giá chưa commit thì chờ rồi đọc bản đã commit (READ COMMITTED đọc lại dòng nó vừa chờ) → mọi ghế một booking lấy giá từ **một** phiên bản.
- Đo (cổng = transaction đổi giá chưa commit): code thật **chờ** rồi lấy giá mới; đối chứng không `FOR SHARE` **không chờ**, và ở kịch bản ngược booking commit **sau** lần đổi giá mà vẫn mang giá cũ.
- Test "không bao giờ trộn giá cũ/mới" **vẫn xanh khi bỏ khoá** — một câu lệnh đã đọc một snapshot. Khoá chỉ được chứng minh bởi test có bên phải **chờ** (B1/B2).

Thanh toán (Day 49B, Decision 14, ADR-009):

- **Ba pha**: (1) transaction ngắn — claim key, kiểm booking, ghi payment `PROCESSING`; (2) **không transaction** — gọi gateway; (3) transaction ngắn — ghi kết quả + lưu response vào key, thành công thì `confirmHold` (`HELD → CONFIRMED`, ghế `BOOKED`, một câu lệnh).
- **Thua race ở pha 3** (booking vừa hết hạn/bị huỷ khi đang trừ tiền): `REFUND_PENDING` → **commit** → gọi refund → `REFUNDED`. Ghi ý định trước hành động: crash giữa chừng vẫn còn dấu vết cho 49C.
- **Biên 60 s** (BR-PAY-07): chỉ **bắt đầu** trả khi hold còn > 60 s → hoàn tiền hiếm. Không "đóng băng" job hết hạn khi đang thanh toán: phải sửa câu quét Day 48B, và crash sau pha 1 sẽ giữ ghế mãi khi chưa có 49C.
- Đo (race test E, charge 1 s): gọi gateway **trong** transaction → huỷ phải chờ **908–922 ms**, job hết hạn (`SKIP LOCKED`) **bỏ qua** booking; ba pha → huỷ **2–11 ms**. Pha 3 đúng giây hết hạn chạy cùng job: 17–19/20 confirm thắng, còn lại expire thắng + hoàn tiền — mỗi booking đúng **một** kết cục.
- Race test A: 10 request cùng key → **1** lần charge, 1×`201`, 9×`409 IDEMPOTENCY_KEY_IN_PROGRESS`.

Lỗi thanh toán và đối soát (Day 49C, Decision 15, ADR-010):

- **Ba kết quả, không phải hai.** Timeout / mất kết nối / crash ngay sau khi gửi = **không rõ**: provider có thể đã trừ tiền. Adapter tự cắt (`AbortController`) và trả `{ outcome: "unknown" }`; request trả **`202`**, payment giữ `PROCESSING`, key giữ `IN_PROGRESS`. Đánh `FAILED` → khách trả lại → **trừ hai lần**.
- **Đối soát = charge lại với cùng `paymentId`** (idempotency key phía provider): có rồi thì trả lại kết quả cũ, chưa có thì trừ bây giờ → sau lời gọi chỉ có **một** kết quả. "Chỉ hỏi" yếu hơn: "không tìm thấy" rồi request kẹt trên mạng tới sau vẫn trừ tiền. Giá phải trả: giữ token khi `PROCESSING` (CHECK xoá khi rời trạng thái).
- **`next_attempt_at` làm ba việc**: ngưỡng tuổi (pha 1 đặt = timeout + 30 s, sau request sống), **lease** (claim đẩy lên rồi commit, instance khác bỏ qua khi đang gọi gateway), backoff. `SKIP LOCKED` một mình không đủ vì khoá mất khi commit.
- **Một pha 3 dùng chung** (`SettlePayment`) cho request và job; key hoàn tất theo `payment_id`. Bên đến sau: transition có điều kiện không khớp → throw → rollback **cả** confirm booking.
- **Refund chỉ ở job**: 1, 2, 4, 8 phút; lần 5 hoặc lỗi vĩnh viễn → `REFUND_FAILED` + log error — ý tưởng DLQ cho tiền. `PROCESSING` thì **không** có trạng thái cuối do job đặt (sẽ là đoán).
- **Key hết hạn, bất biến thì không**: xoá key `COMPLETED` sau 24 h; gửi lại → booking `CONFIRMED` trả `409`, `UQ_payments_booking_succeeded` chặn trừ lần hai.
- Đo (e2e, timeout 4 s, delay 2 s): `tok_lost_response` → `202` sau 4,0 s; cùng key `409` trong 7 ms; sau job → `201` phát lại. Huỷ lúc đang trừ tiền → `409` sau **2,0 s** (Day 49B: 16 s vì chờ refund).

Huỷ chuyến bay dây chuyền (Day 52, Decision 18, ADR-011):

- **Phương án B**: một transaction ngắn đổi chuyến sang `CANCELLED` (compare-and-set + audit), **không** chạm ghế/booking/thanh toán; từ lúc commit `onSaleSql` từ chối mọi câu giữ ghế. Job 30 s huỷ từng booking sống, mỗi booking một transaction, claim `FOR UPDATE SKIP LOCKED`.
- **Điều khiển bởi trạng thái** (tiền thân Saga): "chuyến `CANCELLED` còn booking sống" chính là việc còn lại → crash thì chạy lại là tiếp, hai instance không giẫm nhau, không cần dedupe event.
- **Lõi huỷ dùng chung** (`createCancelBookingInTransaction`), lý do là tham số: `CUSTOMER` giữ mốc 24 h; `AIRLINE` bỏ mốc nhưng **đòi** chuyến `CANCELLED`. Lưu ở `cancellation_reason` (CHECK có ⇔ `CANCELLED`).
- **Thanh toán thua chuyến đã huỷ**: `confirmHold` thêm CTE `flight` `FOR SHARE` + `status <> 'CANCELLED'`. Pha 3 chờ sau `UPDATE` chưa commit của lệnh huỷ → đọc lại bản mới → 0 dòng → hoàn tiền. Đối chứng B': câu cũ xác nhận được trên chuyến đã huỷ.
- **Thí nghiệm deadlock**: phương án A (chỉ trong test) ép thứ tự với câu giữ ghế 12A → `40P01` **3/3**; lệnh huỷ thật cùng xen kẽ → 0. Không ép: 0 deadlock nhưng **không câu giữ ghế nào bị từ chối** — vì câu giữ ghế tới sau được `FOR SHARE` ngay, chen trước `UPDATE` đang chờ (đã ép thành test "A (queue)").
- Đo (100 booking đã trả): B giữ dòng chuyến 3–8 ms, mỗi transaction job median 5–9 ms; A giữ 536–601 ms và người giữ ghế cùng chuyến chờ đúng chừng đó. **Tổng thời gian như nhau** — B mua được khoá ngắn, không mua tốc độ.
- Bất biến mới: `AIRLINE` chỉ trên chuyến `CANCELLED`; không `BOOKING_CONFIRMED` sau `FLIGHT_CANCELLED` (so `occurred_at` → test phải dùng **đồng hồ tăng dần**); hàm riêng "dây chuyền xong" (không phải bất biến toàn cục — trong khoảng trung gian nó sai là đúng).

Báo cáo admin (Day 53, Decision 19):

- **Một báo cáo, một snapshot**: ở READ COMMITTED mỗi **câu lệnh** có snapshot riêng → huỷ booking giữa hai câu của manifest cho "3 ghế bán" trên danh sách 1 người. Cách chữa: một câu duy nhất (tỷ lệ lấp đầy, audit) hoặc transaction **`REPEATABLE READ READ ONLY`** (manifest) — transaction chỉ đọc ở mức này **không bao giờ** lỗi serialization nên không cần thử lại. Race test có cổng chặn giữa hai câu + đối chứng READ COMMITTED + mutation.
- **Snapshot dài cản vacuum** → mọi báo cáo có trần (một chuyến; 31 ngày và 50 chuyến/trang; 31 ngày hoặc một đối tượng và 100 dòng/trang), không chỉ vì độ trễ.
- **Index theo truy vấn**: `audit_logs` không có index từ Day 38 vì chưa ai đọc. Truy vấn đầu tiên quyết định hình dạng: `(target_type, target_id, occurred_at DESC, id DESC)` và `(occurred_at DESC, id DESC)`; không có target/khoảng → `422 FILTER_REQUIRED`. Đo 300 000 dòng: 48,8 ms → **0,08 ms** (6 538 → 19 buffer). Actor không có index → lọc 31 ngày + một actor vẫn đọc ~51 000 dòng (giá phải trả, ghi rõ).
- **Index không chữa được việc đếm**: load factor chọn chuyến qua index trong 5 buffer, rồi đếm ~9 400 ghế nằm trên **8 963 block** heap. Chữa thật = covering index hoặc bộ đếm theo hạng (một read model nhỏ) — chưa cần ở 50 chuyến/trang.
- **Cột hoàn tất dây chuyền** `cascade_completed_at`: chỉ thêm cột chưa đủ — câu claim `ORDER BY booking.id` vẫn đi hết booking theo PK; đổi sang **`ORDER BY flight.id, booking.id`** thì planner đi từ partial index chuyến đang chờ: 39 213 → **1 buffer** khi không còn việc.

### 2.5 Migration an toàn

- **Expand → backfill → contract** (Day 44, 46, 47, 48A): thêm cột nullable → điền dữ liệu → khối `DO` **đối soát và từ chối kèm danh sách + HINT** thay vì xoá dữ liệu, rồi mới `NOT NULL`/drop.
- `**migrationsTransactionMode: "each"**` (Day 46): contract bị từ chối thì expand + backfill vẫn được giữ, người sửa dữ liệu tay rồi chạy lại.
- Luôn thử trên **dữ liệu dev cố tình làm lệch** (chuyến bán quá số ghế, booking không có ghế…) để chứng minh contract biết từ chối.
- `IMMUTABLE` khai báo cho hàm dùng trong index chỉ đúng khi interval **không có phần ngày/tháng** (`'1440 minutes'`, không `'1 day'`).
- Sinh ngẫu nhiên trong SQL không cần extension: byte của `gen_random_uuid()` `% 32` (backfill mã đặt chỗ).
- **Không backfill thứ không suy ra được** (Day 49A): giá BUSINESS và chuyến USD không có nguồn → contract **từ chối kèm danh sách**, người đặt giá bằng psql. Không bao giờ để tỷ giá trong migration. Booking cũ lấy giá **lúc chạy migration** và migration ghi rõ điều đó.
- **Ràng buộc đúng hôm nay**: `CHECK (amount_vnd <= 9007199254740991)` — số lớn hơn sẽ lưu được nhưng làm chuyến bay không đọc được nữa; chặn lúc ghi tốt hơn throw lúc đọc.

### 2.6 Messaging

- **Outbox**: ghi event cùng transaction với dữ liệu; relay 5s publish rồi `markPublished`. Đánh đổi: giao trễ, có thể giao **2 lần**, một dòng độc ở đầu chặn cả hàng.
- **DLQ** với fanout DLX; consumer sở hữu topology; publisher phải assert **cùng argument**.
- **Consumer**: `prefetch(1)`, ack tay, `nack(requeue:false)`; validate event trên dây bằng parser trong `packages/contracts`.
- **Tiến hoá contract**: thêm trường optional (expand); **không đổi nghĩa tên event** → tạo `booking-held` mới thay vì để `booking-created` mang nghĩa khác; giữ consumer cũ đọc message còn tồn.
- **Không log PII**: consumer `booking-held` log reference + số hành khách, không log tên; `booking-expired` (Day 48B) log reference + số ghế.
- **Field cũ mất nghĩa nhưng consumer còn đọc** (Day 49A): `priceInCents`/`currency` không còn trên `Flight`, producer vẫn gửi giá trị suy ra (giá ECONOMY, `"VND"`) và đánh dấu `@deprecated`; thêm `fares`, `total` dạng optional.
- **`booking-confirmed`** (Day 49B): event đầu tiên nghĩa là "khách thật sự có ghế"; mọi field bắt buộc vì chưa có message cũ cần tương thích. Consumer log reference + số tiền, không log tên.
- **Event do job sinh ra** (Day 48B) không có request phía sau → `correlationId` = chính `eventId`. Actor audit là `system/booking-hold-expiry`.
- **Reconnect lười trong process** (Day 41): app không crash nên Docker không có tín hiệu restart → publisher tự nối lại khi publish tiếp theo.

### 2.7 Bảo mật

- **BOLA** (Day 44): `BookingAccessScope = owner | admin` truyền vào **mọi** query, kể cả query phụ chọn lỗi; booking của người khác trả **404 giống hệt** booking không tồn tại. Tra cứu theo mã đặt chỗ dùng cùng luật (mã 6 ký tự dễ đoán hơn UUID).
- **Chống dò tài khoản**: login sai email/sai mật khẩu cùng một body.
- **Mass assignment**: repository không có tham số `role`; promote admin chỉ qua CLI.
- **Least privilege Postgres**: mỗi service một role `NOSUPERUSER`, `REVOKE CONNECT ... FROM PUBLIC`; có test khẳng định "không phải superuser".
- **Token giữ role cũ đến khi hết hạn** — promote xong phải login lại.
- **Response công khai dùng allow-list key**: test duyệt mọi key ở mọi độ sâu của seat map, field mới lỡ thêm (bookingId…) sẽ làm test fail.

### 2.8 Testing

- **Hai tầng (ADR-005)**: unit/HTTP trên fake (logic nghiệp vụ); integration trên Postgres thật (transaction, constraint, race). **Không test race trên fake** — fake đơn luồng không thể fail.
- **Contract test**: cùng một bộ hành vi chạy trên fake **và** Postgres → fake không trôi khỏi thực tế.
- **Race test** qua use case thật, pool 10 connection; **barrier** để ép thứ tự xen kẽ thay vì `sleep`; luôn kết thúc bằng **kiểm bất biến trên bảng**.
- **Control test**: dựng biến thể sai (không `SKIP LOCKED`, không khoá, khoá sai thứ tự) **chỉ trong test** để đo cái mình đang được bảo vệ khỏi.
- **Mutation**: sửa hỏng code có chủ đích → đúng test tương ứng phải fail → hoàn tác, `grep MUTATION` = 0. Mutation sống sót = một phát hiện (Day 48A `ORDER BY`).
- **Mutation phải giữ SQL hợp lệ** (Day 48B): bỏ điều kiện `> $2` làm `$2` không còn được dùng → Postgres không suy được kiểu → 14 test fail vì lỗi cú pháp, **không phải bằng chứng**. Giữ tham số, chỉ đổi hành vi.
- **Race test cần "cổng"** (Day 48B): câu lệnh đơn chạy quá nhanh, race không bao giờ xảy ra; giữ khoá 12A ở một transaction thứ ba để ép hold xếp hàng trước release → thứ tự xen kẽ xác định.
- **Cổng bằng transaction chưa commit** (Day 49A): giữ một `UPDATE flight_fares` mở, rồi kiểm "hold còn pending sau 50 ms không" → chứng minh **có chờ**. Kịch bản ngược: dừng CreateBooking ở bước ghi audit (recorder chờ tín hiệu) để transaction hold còn mở.
- **Mutation "khai báo CTE nhưng không đọc"** (Day 49A): lấy giá bằng subquery thay vì JOIN CTE `fares` → giá vẫn đúng, **mất khoá**; chỉ race test B bắt được.
- **Đồng hồ giả nhảy ngay sau khi bị đọc**: bắt được code đọc `now` nhiều lần trong một lần chạy.
- **`deepEqual` không thấy thứ tự key** (Day 49B): contract test lưu/đọc response xanh trên Postgres dù `jsonb` đã đổi thứ tự key; e2e so sánh từng byte mới bắt được. Giờ test so `JSON.stringify`.
- **Fake gateway có hook `onCharge`**: chặn ở pha 2 bằng cổng (promise mở tay) để chạy job hết hạn/huỷ **trong lúc** đang trừ tiền.
- **Tiêm lỗi + một hàm bất biến toàn cục** (Day 49C): mỗi test dừng ở một điểm (sau pha 1, trong lúc charge, mất câu trả lời, sau `REFUND_PENDING`, refund lỗi), cho job chạy, rồi gọi `assertMoneyInvariants` so **ledger của fake** (provider thật sự làm gì) với DB. Fake phải **nhớ theo `paymentId`** như provider thật, không thì test thấy "trừ hai lần" giả.
- **Mutation phải hợp lệ** (Day 49C): bỏ lease bằng comment làm `$2` thừa → Postgres lỗi kiểu, mọi test fail — đó là test chết vì cú pháp, không phải vì lease. Làm lại bằng `least($1, $2)` → chỉ race hai instance fail.
- **Differential test** (Day 51): cùng một câu hỏi, so SQL với một bộ lọc **ngây thơ** viết lại từ định nghĩa nghiệp vụ, **không import gì từ `src/`**, trên 50 thế giới ngẫu nhiên có seed (in `FLIGHT_SEARCH_SEED=<n>` khi fail, kể cả khi code **ném lỗi**). Đột biến "lọc theo ngày UTC" fail ngay seed đầu.
- **Đồng hồ tiêm vào thay vì đo mili-giây thật** (Day 51): test gateway từng assert `45 ≤ elapsed < 1000` — máy bận là fail. Giờ test tự quyết khi nào `wait` xong, khi nào timeout bắn.
- **Đối chiếu số test** sau mỗi thay đổi; đừng tin "xanh" mà không nhìn số (`tests `** bỏ sót 23 file ở Day 36).
- `--test-concurrency=1` cho integration: các file `TRUNCATE` chéo nhau.
- **Database test riêng có hàng rào** (Day 49C): `test:integration` đặt `BOOKING_POSTGRES_DB=booking_test` và `--import` một file từ chối chạy nếu tên không kết thúc `_test` — chạy **trước mọi** `TRUNCATE`. Chứng minh bằng cách cố tình trỏ vào `booking_db`.

### 2.9 Vận hành

- Liveness `/live` cho restart, readiness `/ready` (`SELECT 1`) cho traffic.
- **`JobScheduler.stop()` chờ lượt đang chạy** (Day 48B): trước đó chỉ xoá timer, `close()` có thể huỷ DataSource dưới một transaction đang dở.
- Trước `docker compose down -v`: kiểm `ps aux | grep tsx` — xoá volume dưới process đang chạy.
- WSL đôi khi dừng container Postgres (exit 255) → `docker compose start postgres`, **không** `-v`.
- Image monorepo: build context ở root, build `contracts` trước, `npm ci --ignore-scripts`.

---

## 3. Bẫy đã gặp — đọc lướt trước khi code

1. COMMIT trên transaction lỗi → ROLLBACK im lặng (Day 38).
2. Repository cache `getRepository()` → không tham gia transaction (Day 37).
3. Glob `**` trong npm script chạy bằng `sh` → mất test im lặng (Day 36).
4. Test integration chạy bằng superuser che lỗi quyền (Day 40).
5. `.returning("flight_id")` → RETURNING bị bỏ, không lỗi (Day 39).
6. Exclusion constraint + insert đồng thời → `40P01`, không phải `23P01` (Day 46).
7. `Intl` trên Node 22 đổi `Asia/Ho_Chi_Minh` → `Asia/Saigon` và nhận cả `"+07:00"` (Day 45).
8. Bảng vừa `TRUNCATE` sau autovacuum → planner chọn Seq Scan, test index fail (Day 47).
9. Bỏ `ORDER BY` khi khoá mà test vẫn xanh — do plan, không do code (Day 48A).
10. Commit một nửa khi giữ nhiều ghế; FK deferred biến 409 thành 500 (Day 48A).
11. `UPDATE … SET booking_id = NULL … RETURNING booking_id` trả giá trị **mới** (NULL) → join rỗng (Day 48B, câu đối chứng).
12. Nhiều hold cùng hạn được quét theo `id` (UUID ngẫu nhiên), không theo thứ tự tạo trong test (Day 48B).
13. Index chỉ có `hold_expires_at` mà query `ORDER BY hold_expires_at, id` → vẫn Incremental Sort; cần `(hold_expires_at, id)` (Day 48B).
14. Cột `price_in_cents` thật ra chứa **đồng** — tên cột không phải đơn vị; đơn vị nằm trong kiểu/tên (`amount_vnd`) (Day 49A).
15. `pg` trả `bigint` dưới dạng **chuỗi**; `Number("")` là `0`, `Number("9007199254740993")` làm tròn im lặng → parse bằng regex + kiểm safe integer (Day 49A).
16. CTE `SELECT … FOR SHARE` mà không ai đọc thì Postgres **không chạy** → không có khoá nào (Day 49A).
17. `jsonb` lưu bản chuẩn hoá: **sắp lại thứ tự key** → response "phát lại" không giống từng byte. Cần trả nguyên văn thì dùng `json` (Day 49B).
18. Fingerprint thiếu path → cùng chuỗi key cho booking khác sẽ phát lại câu trả lời của booking cũ (race test B tự dính khi dùng lại key giữa các vòng, Day 49B).
19. Chạy `npm run test:integration` trên `booking_db` **xoá sạch dữ liệu dev** (TRUNCATE) — test và dev đang dùng chung database (Day 49B; sửa ở Day 49C bằng `booking_test`).
20. `catch` chung quanh lời gọi gateway biến mọi lỗi thành `FAILED` → khách trả lại → trừ hai lần. Kết quả không rõ phải là một **giá trị riêng** (Day 49C).
21. Job gọi gateway tuần tự trong một lô 20 payment có thể chạy 20 × timeout, **vượt lease** của payment cuối → instance khác lấy lại. Gọi song song trong lô (Day 49C).
22. Trong zsh, `set -- $chuoi` **không** tách từ như bash → script e2e gửi key có dấu cách (Day 49C).
23. READ COMMITTED: một câu lệnh đọc **snapshot lúc nó bắt đầu**. Câu `UPDATE … ` chờ khoá xong vẫn tìm các dòng **khác** (ghế) theo snapshot cũ → huỷ chờ một lần đổi ghế đã nhả ghế cũ, bỏ sót ghế mới. Khoá dòng cha bằng **câu riêng trước** (Day 50).
24. Khoá trước "cho chắc" mà không có điều kiện → job `SKIP LOCKED` bỏ qua dòng đó, hành vi cũ đổi (race test C của Day 48B bắt được, Day 50).
25. Fake flight store của test HTTP tạo ghế toàn ECONOMY, bỏ qua layout máy bay vừa đăng ký → không test được khác hạng ở tầng HTTP; dùng contract + e2e (Day 50).
26. Lọc theo **ngày UTC** thay vì ngày địa phương: chuyến 06:00 sáng ở VN (23:00 UTC hôm trước) biến mất khỏi ngày của nó (Day 51).
27. Đo hiệu năng trên dữ liệu test vài dòng rồi kết luận. Trên 3,9 triệu ghế mới thấy **đếm ghế** mới là phần tốn, không phải tìm chuyến (Day 51).
28. Fixture "chuyến 0 ghế" từng nghĩa là "hết chỗ"; khi thêm kiểm tra hạng nó thành "không có hạng này". Hết chỗ thật = có ghế nhưng đã bị giữ (Day 51).
29. Ghi file JSON bằng `json.dumps` định dạng lại cả file Postman (352 dòng diff cho 11 thay đổi) → sửa theo **chuỗi văn bản** để diff đúng chỗ (Day 51).
30. Route `/api/flights/search` phải khai báo **trước** `/api/flights/:id`, không thì `search` bị hiểu là id (Day 51).
31. `dataSource.query("UPDATE … RETURNING …")` của TypeORM trả `[rows, count]`, không phải `rows` → bọc trong CTE `WITH x AS (UPDATE …) SELECT … FROM x` (Day 52).
32. Gọi một use case **bên trong** callback của transaction khác (kể cả "chỉ để bắt đầu") → nó thừa hưởng ngữ cảnh `AsyncLocalStorage` → `NestedTransactionError`. Bắt đầu từ bên ngoài, dùng cổng để chờ (Day 52).
33. Bất biến so thời gian trong audit vô dụng khi test dùng **một mốc giờ cố định** cho mọi sự kiện — hai mốc bằng nhau không phân thứ tự được (Day 52).
34. Số hiệu chuyến + giờ bay vẫn unique khi chuyến đã huỷ → chạy lại folder Postman bị `409 FLIGHT_ALREADY_EXISTS`; máy bay thì được giải phóng (Day 52).
35. Test race "không ép thứ tự" pass mà chưa chạm tới vế cần kiểm: 50 vòng không câu giữ ghế nào bị từ chối. Đếm kết quả từng loại, và ép thứ tự cho vế còn thiếu (Day 52).

36. Race test có cổng chặn fail giữa chừng → transaction của cổng **còn mở** → `TRUNCATE` của test sau chờ mãi, cả bộ treo im lặng. Thêm `--test-timeout` + `--test-force-exit` để treo thành lỗi có tên (Day 53).
37. newman `--export-collection` **không** xuất collection variable đặt lúc chạy, chỉ xuất environment → dữ liệu chia giữa hai lần newman phải để ở environment (Day 53).
38. Thêm cột "đã xong" mà câu claim vẫn `ORDER BY booking.id LIMIT 1` → planner đi từ phía booking, đọc mọi booking sống; phải xem `EXPLAIN` chứ không đoán (Day 53).
39. Thêm một ký tự vào cuối chuỗi base64 không làm hỏng nội dung (6 bit lẻ bị bỏ) → test "cursor hỏng" phải sửa ký tự **giữa** chuỗi (Day 53).
40. `IF NOT EXISTS` có thể trả bình thường dù index trùng tên đang `INVALID`. Kiểm tra định nghĩa và `pg_index.indisvalid`, rồi dùng lệnh `CONCURRENTLY` ngoài transaction để sửa index đúng (Day 55).
41. Chỉ nhìn status `404` dễ dẫn đến đọc nhầm nhánh nghiệp vụ. Lưu body và dấu nhận diện server. Kiểm tra status ngay khi chuẩn bị dữ liệu để lỗi ở bước setup dừng đúng chỗ (Day 55).

---

## 4. Câu hỏi tự kiểm tra

1. Vì sao `/ready` lỗi không được làm container restart?
2. Outbox giải quyết chặng nào mà DLQ không giải quyết được? Đánh đổi của outbox là gì?
3. Khi nào dùng OCC, khi nào dùng `SKIP LOCKED`, khi nào phải chờ khoá theo thứ tự?
4. Vì sao bắt `23505` trong transaction lại nguy hiểm, và `ON CONFLICT DO NOTHING` khác gì?
5. Query phụ "chỉ để chọn mã lỗi" làm lộ dữ liệu như thế nào nếu không có scope?
6. Expand/backfill/contract khác gì một migration `ALTER ... NOT NULL` thẳng? Vì sao contract nên **từ chối** thay vì xoá?
7. Vì sao `CLOSED`/`DEPARTED` không lưu vào DB mà dẫn xuất từ đồng hồ?
8. Một mutation sống sót nói lên điều gì?
9. Vì sao tồn kho ghế do job xử lý, còn trạng thái booking thì suy ra khi đọc?
10. Huỷ đúng tại giây hết hạn trả gì? Vì sao không để "huỷ thắng khi dòng còn ghi HELD"?
11. Vì sao tiền VND lưu số đồng nguyên chứ không nhân 100? `bigint` đi từ Postgres sang JS thế nào cho an toàn?
12. Giá đổi sau khi giữ ghế thì khách trả giá nào? `FOR SHARE` trên dòng giá thêm được bảo đảm gì mà snapshot của một câu lệnh chưa có?
13. Vì sao không gọi gateway trong transaction? Hai hậu quả đo được ở race test E là gì?
14. Vì sao ghi `REFUND_PENDING` **trước** khi gọi refund, không phải sau?
15. Idempotency-Key chặn được gì và **không** chặn được gì? Cái gì chặn hai tab với hai key khác nhau?
16. Gateway ném lỗi không rõ đã trừ tiền chưa: vì sao **không** release key?
17. "Không rõ" khác "thất bại" thế nào? Vì sao đối soát **charge lại cùng id** chứ không chỉ hỏi trạng thái?
18. Ngưỡng tuổi, lease và chuyển trạng thái có điều kiện: mỗi cái chặn được gì, thiếu cái nào thì sao?
19. Vì sao timeout tối đa 20 s mà không phải 30 s?
20. Xoá Idempotency-Key sau 24 h có mở ra khả năng trừ tiền hai lần không? Cái gì chặn?
21. Đúng 24 h trước giờ bay còn huỷ được không? Vì sao mốc phải nằm trong câu huỷ chứ không ở một câu đọc trước?
22. Vì sao huỷ booking đã trả tiền không gọi refund ngay trong request?
23. Vì sao đổi ghế khoá hai ghế theo (row, letter) chứ không "ghế của mình trước"? A' đo được gì?
24. Vì sao đổi ghế không cần Idempotency-Key mà thanh toán thì cần?
25. Snapshot của một câu lệnh gây lỗi gì ở câu huỷ cũ khi có đổi ghế? Sửa thế nào mà không làm hỏng job hết hạn?
26. Vì sao `confirmHold` không cần khoá trước như câu huỷ? Điều gì sẽ làm nó sai?
27. "Tìm chuyến ngày 20/11" là khoảng UTC nào cho SGN? Cho LHR vào ngày đổi giờ? Vì sao không bọc `departure_at` trong `AT TIME ZONE`?
28. Vì sao tìm kiếm dùng keyset mà danh sách admin vẫn OFFSET? Cursor chứa gì, vì sao cần hash, vì sao không cần khoá bí mật?
29. Vì sao "còn 2 chỗ" phải trong **một hạng**, và vì sao câu giữ ghế tự động cũng phải đổi theo?
30. Differential test bắt được gì mà contract test dễ bỏ sót? Vì sao bộ lọc ngây thơ không được dùng chung hàm với code production?
31. Vì sao request huỷ chuyến không huỷ luôn các booking? Ba lý do (khoá, thứ tự khoá, phục hồi) và cái giá phải trả là gì?
32. Job dây chuyền an toàn khi chạy hai instance, hoặc chạy lại sau crash, nhờ những gì?
33. Vì sao bỏ mốc 24 h bằng **lý do huỷ** chứ không bằng cờ `force`? `AIRLINE` còn đòi thêm điều kiện gì?
34. Pha 3 thanh toán chạy đúng lúc chuyến bị huỷ: ba thứ tự có thể xảy ra, mỗi cái kết thúc thế nào? Vì sao phải `FOR SHARE` mà không chỉ JOIN?

35. Báo cáo hai câu SQL tự mâu thuẫn thế nào ở READ COMMITTED? Vì sao `REPEATABLE READ READ ONLY` không cần thử lại, và vì sao báo cáo vẫn phải có trần?
36. Khi nào nên tạo index cho bảng audit chỉ tăng? Hình dạng index lấy từ đâu, vì sao tạo `CONCURRENTLY`?
37. Cursor của audit log chỉ là SHA-256, không có khoá bí mật — có an toàn cho dữ liệu riêng tư không? Điều kiện nào làm nó an toàn?
38. Manifest là dữ liệu cá nhân dù chỉ admin xem: trả trường nào, ghi audit gì, và nếu ghi audit thất bại thì sao?
39. Vì sao một Promise chờ `AbortSignal.timeout()` có thể bị `node:test` hủy trước mốc 60 giây?
40. Khi chạy `up` sau một lần tạo index bị ngắt, xử lý thế nào nếu index hợp lệ, invalid, thiếu hoặc trùng tên nhưng sai định nghĩa?

---

## 5. Tiếp theo

**Sau Day 55**, dùng R0 để lập G0 ở Day 56/E0. Chụp golden HTTP hai lần để đối chiếu, rà bất biến
từng kịch bản race và đo lại thời gian adapter/HTTP. E1 bắt đầu sau khi chốt G0. Xem
[kế hoạch E](../../phase-e-plan.md#incremental-e-sequence) để biết tiêu chí và cách hoàn tác.

Liên quan: [race-conditions/](./race-conditions/README.md), [interview/](./interview/README.md), [use-cases/](./use-cases/README.md); note tiếng Anh [flight-cancellation-cascade.md](../flight-cancellation-cascade.md), [flight-search-local-dates-and-keyset.md](../flight-search-local-dates-and-keyset.md), [payments-and-idempotency-keys.md](../payments-and-idempotency-keys.md) (có mục Day 49C), [money-and-price-snapshots.md](../money-and-price-snapshots.md), [hold-expiry-and-time-boundaries.md](../hold-expiry-and-time-boundaries.md), [all-or-nothing-holds-and-lock-ordering.md](../all-or-nothing-holds-and-lock-ordering.md), [object-level-authorization.md](../object-level-authorization.md), [exclusion-constraints.md](../exclusion-constraints.md), [outbox-and-relay.md](../outbox-and-relay.md); ADR-004/005/007/008/009/010/011, domain-model Decision 16–18, `.cursor/progress/DAY-*.md`.
