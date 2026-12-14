# Phỏng vấn: testing

### 1. Chiến lược test của bạn?

**Trả lời:** Hai tầng (ADR-005):
- **Unit/HTTP** trên **fake in-memory** viết tay (không thư viện mock): logic nghiệp vụ, validation,
  mapping HTTP. Nhanh, không cần hạ tầng. Census Day 54 có 640 test API, nhưng 30 lượt đo đều
  có 4 test simulator bị hủy; không được gọi là bộ test xanh.
- **Integration** trên **Postgres thật**: transaction, constraint, migration, race. Day 54 chạy
  309/309 xanh một lượt trên `booking_test` (124,043 giây).

Fake không mô phỏng rollback hay khoá — đó là hành vi của DB, chỉ test trên DB thật. **Không bao
giờ test race trên fake** vì fake đơn luồng không thể fail.

### 2. Làm sao chắc fake không khác Postgres?

**Trả lời:** **Contract test**: một bộ hành vi (`tests/contracts/booking-repository.contract.ts`)
chạy trên **cả** fake và adapter Postgres. Fake sai lệch thì contract fail. Đã chứng minh bằng cách
làm hỏng fake: 6/7 case fail.

### 3. Mutation testing là gì, bạn làm thế nào?

**Trả lời:** Cố tình sửa hỏng đúng chỗ code bảo vệ một luật, chạy test, **đúng** test tương ứng
phải fail, rồi hoàn tác và `grep MUTATION` = 0. Không dùng tool, làm tay cho từng thay đổi quan
trọng. Ví dụ: bỏ `enough.ok` → test commit một nửa fail; bỏ scope → 4 test BOLA fail.
**Mutation sống sót** là phát hiện: bỏ `ORDER BY` khi khoá ghế mà test vẫn xanh → EXPLAIN cho thấy
plan tình cờ sort.

### 4. Test race condition thế nào?

**Trả lời:** Trên Postgres thật, qua use case thật, `Promise.all` N request; dùng **barrier** để ép
thứ tự xen kẽ; **control test** bỏ từng cơ chế để đo; kết thúc bằng kiểm bất biến trên bảng; chạy
10 lần liên tiếp. Chi tiết: [../race-conditions/06-cach-test-race-condition.md](../race-conditions/06-cach-test-race-condition.md).

### 5. Xử lý thứ không xác định (thời gian, id ngẫu nhiên)?

**Trả lời:** Inject qua dependency: `getCurrentTime: () => FIXED_TIME`, `generateId`,
`generateReference`. Test ép trùng mã đặt chỗ bằng cách cho `generateReference` trả cùng một mã.

### 6. Một lần test "xanh" nhưng sai?

**Trả lời:**
- Day 36: npm chạy script bằng `sh` không có globstar → `tests/**/*.test.ts` chỉ khớp một cấp,
  **23 file test biến mất** mà vẫn xanh. Phát hiện nhờ nhìn số test. Từ đó luôn **đối chiếu số
  test**: `trước − xoá + thêm = sau`.
- Day 37: repository không tham gia transaction, mọi test xanh; chỉ test rollback chéo bảng lộ ra.
- Day 47: test index outbox fail sau race test vì autovacuum + TRUNCATE làm planner chọn Seq Scan
  → sửa test thành "index **có thể** phục vụ query" (`enable_seqscan = off`).

### 7. Test HTTP viết thế nào?

**Trả lời:** `supertest` chạy trên `createApp()` với fake. Tên test là câu mô tả hành vi đầy đủ
(“another account's booking answers GET exactly like a missing one: 404 with the same body”).
Có test allow-list key cho response công khai.

### 8. E2E?

**Trả lời:** Mỗi ngày kết thúc bằng e2e trên docker compose: gọi HTTP, kiểm bảng bằng psql, đọc log
notifier, chạy folder Postman bằng newman. Ví dụ Day 48A: 10 request đồng thời 3 khách trên chuyến
10 ghế → 3×201, 7×409, còn 1 ghế, psql xác nhận không ghế mồ côi.

### 9. Test một thứ phụ thuộc thời gian (hold 15 phút) thế nào?

**Trả lời:** Không làm thời lượng thành config chỉ để test. Unit: đồng hồ inject, test **đúng tại
thời điểm hạn** và trước 1 ms (cách xa 1 phút không phân biệt `<` với `<=`). Có cả đồng hồ giả
**nhảy ngay sau khi bị đọc** để bắt code đọc `now` nhiều lần trong một lần chạy job. E2E: lùi
`hold_expires_at` bằng psql rồi chờ job 60 s; Postman tách 2 folder, bước psql ở giữa.

### 10. Một mutation "fail" nhưng không phải bằng chứng?

**Trả lời:** Day 48B tôi bỏ điều kiện `hold_expires_at > $2` khỏi câu huỷ; 14 test fail — nhưng vì
`$2` không còn được dùng, Postgres không suy được kiểu tham số, tức là **lỗi SQL**, không phải hành
vi sai. Làm lại giữ `$2` (`$2::timestamptz IS NOT NULL`) → đúng 1 test biên fail. Ngược lại có
mutation **sống sót** (bỏ `ORDER BY` khi nhả ghế) và tôi ghi nó lại thay vì giấu.

### 11. Test nào **không** chứng minh điều bạn tưởng? (Day 49A)

**Trả lời:** Race test C: 20 vòng, hai booking đua một lần đổi giá, kiểm "không booking nào trộn giá
cũ với giá mới". Nghe như test khoá dòng giá — nhưng bỏ `FOR SHARE` thì nó **vẫn xanh**, vì một câu
lệnh đã đọc mọi giá từ một snapshot. Mutation cho thấy điều đó. Tôi giữ C vì nó canh *hình dạng*
(một câu lệnh — refactor thành truy vấn giá từng ghế sẽ trộn được), còn khoá thì chứng minh bằng
B1/B2: dựng một transaction đổi giá chưa commit làm "cổng" và kiểm hold còn pending sau 50 ms; kịch
bản ngược thì dừng CreateBooking ở bước ghi audit để transaction hold còn mở. Mỗi test có bản đối
chứng không `FOR SHARE` chạy ra kết quả khác.

### 12. Chứng minh hệ thống thanh toán "luôn về trạng thái đúng" thế nào? (Day 49C)

**Trả lời:** Tiêm lỗi tại **từng ranh giới** process có thể dừng: sau pha 1 trước khi gọi gateway,
trong lúc charge (provider chưa nhận), provider đã trừ nhưng mất câu trả lời, sau khi commit
`REFUND_PENDING`, refund lỗi tạm thời / vĩnh viễn. Mỗi test cho job đối soát chạy rồi gọi **một hàm
bất biến toàn cục**: so ledger của fake gateway (provider *thật sự* làm gì) với database — tiền bị
trừ ⇔ `SUCCEEDED` + `CONFIRMED`, hoặc đã hoàn, hoặc `REFUND_FAILED`; mỗi id trừ/hoàn tối đa một lần;
ghế khớp booking; key khớp trạng thái cuối. Fake phải nhớ kết quả theo `paymentId` như provider
thật, nếu không test sẽ thấy "trừ hai lần" giả. Chạy trên `booking_test`, 10 lần liên tiếp.

### 13. Làm sao để integration test không bao giờ phá dữ liệu dev? (Day 49C)

**Trả lời:** Database riêng `booking_test` và một **hàng rào** chạy trước mọi test: script
`test:integration` nạp (`--import`) một file đọc tên database bằng đúng hàm config mà test dùng, và
thoát nếu tên không kết thúc bằng `_test`. Chứng minh bằng cách cố tình trỏ vào `booking_db`: process
dừng trước khi thân test nào chạy. Rồi chạy cả suite khi app dev đang chạy: số dòng dev không đổi.


### 14. Differential testing là gì, khi nào đáng dùng? (Day 51)

**Trả lời:** Kiểm chứng một cài đặt phức tạp bằng một cài đặt **thứ hai, ngây thơ**: câu SQL tìm
chuyến (tuyến, khoảng ngày theo múi giờ, ghế theo hạng, cửa sổ bán) so với một hàm TypeScript duyệt
từng chuyến, hỏi `Intl` ngày địa phương, đếm ghế từng cái. Sinh 50 "thế giới" ngẫu nhiên có seed
(cả hai ngày đổi giờ của London, giờ đi đúng nửa đêm ±1 phút, `now` đúng lúc đóng bán) và đòi hai
danh sách **giống hệt, kể cả thứ tự**. Luật quan trọng: bộ lọc ngây thơ **không import gì từ
`src/`** — dùng chung hàm sai thì hai bên cùng sai và test vẫn xanh. Chứng minh giá trị bằng đột
biến: lọc theo ngày UTC → fail ngay seed đầu và in `FLIGHT_SEARCH_SEED=1000` để tái hiện. Bài học
phụ: lỗi **ném ra** (không phải assert) cũng phải in seed.

### 15. Test có thời gian thật bị chập chờn — sửa thế nào? (Day 51)

**Trả lời:** Không tăng timeout rồi để đó. Tìm thứ phụ thuộc đồng hồ thật và tiêm nó vào: gateway
giả lập nhận `timers` (`wait`, `timeoutSignal`), mặc định là thời gian thật; test truyền đồng hồ tự
điều khiển — `wait` chỉ xong khi test cho phép, timeout chỉ bắn khi test `abort`. Thay vì assert
`45 ≤ elapsed < 1000 ms`, test assert "chưa xong trước khi timeout bắn, xong với `unknown` sau đó".
Thêm `--test-reporter=spec` để lần sau fail thì biết tên.

### 16. Test của bạn "xanh" ngay lần đầu — sao biết nó bắt được lỗi? (Day 53)

**Trả lời:** Cố ý phá code xem test có đỏ không (mutation).
- Với báo cáo: đếm hold quá hạn thành "đang giữ" → differential test và test tồn kho fail.
- Lọc ngày theo UTC thay vì múi giờ sân bay → differential test fail.
- Đổi keyset từ `<` thành `<=` → test duyệt trang fail vì có dòng trùng.
- Bỏ `REPEATABLE READ` → race test snapshot fail.

Mỗi lần phá xong đều khôi phục file và so bằng `cmp`.

Thêm một bài học về treo: race test có cổng chặn mà fail giữa chừng sẽ để transaction mở, khiến cả
bộ test treo im lặng. Vì vậy cả bộ unit và integration đều có `--test-timeout`.

### 17. Kiểm chứng refactor không đổi hành vi bằng gì? (Day 54)

**Trả lời:** Sửa baseline trước (R0), rồi tạo golden HTTP/invariant/timing G0 trước mediator.
Giữ status, body **theo byte** và header; cố định ID/đồng hồ từ dependency injection, không sort
key JSON hoặc thay mọi UUID thành một giá trị. Payment replay phải có Postgres thật vì fake và
deepEqual từng bỏ sót jsonb đổi thứ tự key. Golden, checker và timing harness mới được **lập kế hoạch**.

Mỗi phần refactor phải qua đủ suites với count đối chiếu, bất biến/audit/outbox đúng, Postman đầy
đủ hai lần, ngưỡng hiệu năng đã chốt và không đổi migration/schema. Hai bộ integration không được
chạy cùng một database; luôn dọn gate/transaction trong cleanup dù assertion lỗi. Không tái hiện
không đồng nghĩa đã sửa: 0/30 lần treo flights nhưng 0/30 lượt unit xanh là hai kết luận khác nhau.
Lỗi hành vi chưa rõ sau 20 phút thì hoàn tác đúng increment, giữ bằng chứng và điều tra riêng.

**Nguồn:** [hợp đồng kiểm chứng Day 54](../../../../.cursor/progress/DAY-54.md#step-4--safety-net-and-measurable-success-criteria).

### 18. Gỡ lỗi test lặp đều và test chập chờn thế nào? (Day 55)

Với lỗi lặp đều, tôi chạy cùng lệnh trên hai commit với cùng bản Node. Cả Day 52 và Day 53 đều
hủy bốn test simulator trong ba lượt. Chạy riêng file vẫn lỗi. Khi một timer giữ event loop mở,
12 test đều qua. Gọi `unref()` trên cùng timer làm bốn test lại bị hủy. Bản sửa cho test chủ động
phát tín hiệu abort bằng timer inject.

Với lỗi chập chờn, tôi chạy lặp một file rồi so sánh với cả bộ và lưu body HTTP. Có request
trả `404` từ một listener khác. Cùng request trong đối chứng trả `422` khi tới server của test
và trả `404` khi listener IPv4 khác nhận. Fixture bind `127.0.0.1`, chờ server sẵn sàng và đóng
trong `t.after`. Sau sửa, booking và flight đều qua 35/35 lượt chạy riêng. R0 qua 30/30 lượt
unit, mỗi lượt đủ 640 test. [Đối chứng và cách kiểm chứng](../../debugging-test-failures.md)
