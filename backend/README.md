# Certificate Issuer - Backend API

Dịch vụ Express + Ethers v6 cung cấp API đọc, đăng nhập bằng chữ ký ví và chuẩn bị giao dịch ghi cho contract CertificateIssuer. Backend không giữ private key hoặc gửi giao dịch; frontend phải dùng đúng ví ký và gửi giao dịch, rồi chờ xác nhận trên chain.

## Cài đặt và chạy (PowerShell)

Yêu cầu Node.js >=22.13.0. Từ thư mục repo:

```powershell
cd F:\BLC\SertyV\contracts
npm ci
cd ..\backend
npm ci
Copy-Item .env.example .env
npm start
```

Chỉ copy file mẫu khi chưa có .env; giữ lại cấu hình riêng nếu file đã tồn tại. Backend chạy mặc định tại http://localhost:3000. Kiểm tra bằng Invoke-RestMethod http://localhost:3000/api/health.

.env.example dùng RPC Sepolia công khai của [PublicNode](https://ethereum.publicnode.com/) để thử nhanh. Có thể thay bằng RPC riêng trong .env; không commit hoặc chia sẻ URL chứa API key. Dịch vụ kiểm tra đúng chain ID và địa chỉ có mã contract trước khi mở cổng. RPC sai hoặc mất kết nối khi khởi động sẽ khiến tiến trình dừng với thông báo đã ẩn thông tin nhạy cảm.

## Chạy local với Hardhat

Chế độ này dùng ETH giả trên blockchain local, không cần faucet và không phát sinh phí thật. Mở ba terminal tại thư mục repo:

1. Khởi chạy node local: `cd contracts` rồi `npm run node:local`. Giữ terminal này mở.
2. Deploy contract: `cd contracts` rồi `npm run deploy:local`. Lệnh in địa chỉ admin và lưu địa chỉ contract vào file local bị gitignore.
3. Khởi chạy backend: `cd backend` rồi `npm run start:local`. Lệnh dùng chain ID 31337 và contract local, không sửa `.env` Sepolia.
4. Mở frontend tại http://localhost:5173. Khi gửi giao dịch, MetaMask sẽ yêu cầu thêm/chuyển sang mạng Hardhat Local (RPC `http://127.0.0.1:8545`, chain ID `31337`).

Để đăng nhập làm admin, import tài khoản đầu tiên cùng private key do Hardhat in ra khi node khởi động. Chỉ dùng các tài khoản đó trên Hardhat local; không nhập hoặc dùng chúng trên Sepolia hay mainnet. Khi tắt node, blockchain local bị reset; deploy lại trước khi khởi chạy backend lần sau.

## Cấu hình

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| PORT | 3000 | Cổng HTTP |
| RPC_URL / SEPOLIA_RPC_URL | RPC công khai trong file mẫu | RPC_URL được ưu tiên; chế độ local tự đặt URL Hardhat |
| CONTRACT_ADDRESS | 0x5855437E04893A5586Ab81e2129f0725d44E0201 | Contract trên Sepolia |
| CHAIN_ID | 11155111 | Chain ID mong đợi; local Hardhat dùng 31337 |
| CORS_ORIGIN | http://localhost:5173 | Một hoặc nhiều origin chính xác, ngăn bằng dấu phẩy |
| RATE_LIMIT_PER_MIN | 60 | Số request/phút/IP |
| RPC_TIMEOUT_MS | 10000 | Deadline mỗi lệnh gọi RPC, khoảng 100-60000 ms |
| RPC_CONCURRENCY | 10 | Giới hạn thao tác đọc đồng thời, khoảng 1-10 |

Không cấu hình private key. .env được gitignore; chỉ .env.example được commit.

## Chạy test

```powershell
cd F:\BLC\SertyV\backend
npm test
```

pretest build contract từ thư mục contracts. Vitest tự khởi động Hardhat node trên cổng local trống, deploy contract, tạo tổ chức và chứng chỉ thử, điều chỉnh thời gian, kiểm tra API bằng Supertest rồi tắt node. Không cần Sepolia ETH hoặc private key. Signer chỉ xuất hiện trong bộ test để tạo dữ liệu local; không nằm trong dịch vụ sản xuất. Cần cài dependency contracts trước.

Test bao gồm: đủ endpoint; checksum; uint256/JSON; chứng chỉ không hạn/còn hạn/hết hạn/thu hồi; hash đúng/sai/không hợp lệ; phân trang; custom revert; lỗi kết nối và timeout; sai chain hoặc địa chỉ chưa deploy; CORS; body limit; rate limit; che thông tin lỗi; giới hạn fanout và không tính trạng thái theo đồng hồ máy.

## Kiểm tra Sepolia và Postman

npm run check:rpc kiểm tra chain, bytecode, health và dữ liệu chứng chỉ nếu deployment có chứng chỉ. Không phát hành dữ liệu mới.

Import postman/CertificateIssuer.postman_collection.json vào Postman, đặt baseUrl là http://localhost:3000, chạy backend với .env Sepolia rồi chạy collection theo thứ tự. Health lưu certificateCount. Nếu có dữ liệu, certificateId mặc định 1; request chi tiết tự lưu ví và hash cho các request sau. Nếu deployment rỗng, nhóm mẫu dữ liệu được SKIP rõ ràng. Không coi các request bị skip là đã kiểm thử dữ liệu thật.

Có thể chạy cùng collection bằng npm run test:postman khi server đã chạy. Newman được cài trong devDependencies. Nếu có certificateId khác cần dùng: npm run test:postman -- --collection-var certificateId=2.

Khi muốn nghiệm thu đầy đủ trên Sepolia, chủ dự án tạo dữ liệu bằng ví của mình qua frontend hoặc công cụ deploy riêng: một tổ chức verified và các chứng chỉ không hạn, còn hạn, thu hồi cho cùng sinh viên. Các API ghi trả giao dịch để ví người dùng ký và gửi.

## ABI và cấu trúc

src/abi/CertificateIssuer.json chứa ABI đầy đủ từ contract đã compile. Sau khi thay đổi contract: build trong contracts rồi chạy npm run abi:sync trong backend. Nếu ABI thay đổi sau deploy, phải kiểm tra lại địa chỉ deployment trước khi chạy.

- src/server.js: cấu hình, kiểm tra blockchain và lifecycle server.
- src/app.js: middleware, rate limit và routes.
- src/utils/web3.js: một provider/contract dùng chung, timeout và giới hạn đồng thời.
- src/service.js: ghép dữ liệu chứng chỉ với tên issuer, phân trang lịch sử.
- src/utils/validate.js và format.js: kiểm tra và chuẩn hóa dữ liệu.
- src/middleware/errorHandler.js: lỗi JSON không lộ URL hoặc stack.
- test/: kiểm thử tích hợp và các trường hợp lỗi.

## Vận hành

Không cache trạng thái; phản hồi có Cache-Control: no-store. Rate limiter dùng bộ nhớ của từng process và reset khi restart; dữ liệu nghiệp vụ vẫn chỉ đọc từ chain. Khi chạy nhiều instance, cần thiết kế giới hạn ở gateway hoặc shared store. trust proxy mặc định false để không tin X-Forwarded-For do client tự gửi; trước khi đặt sau reverse proxy, cấu hình chính xác số hop/dải IP của hạ tầng, không bật true tùy tiện. CORS chỉ là chính sách trình duyệt, không phải xác thực.

Log gồm method, mẫu đường dẫn, HTTP status và thời gian xử lý. Không ghi query string, RPC URL, body hoặc stack. Timestamp dựa vào blockchain; trạng thái có thể chậm vài giây so với đồng hồ thật. API phân trang ở phía server sau khi nhận toàn bộ danh sách ID từ contract; contract hiện chưa có hàm phân trang on-chain nên lịch sử cực lớn vẫn bị giới hạn bởi RPC.

Deploy Railway/Render và frontend nằm ngoài phạm vi backend Phase 3. Chi tiết response và lỗi: [API_DOCS.md](API_DOCS.md).

## Thông báo

API thông báo theo ví dùng sự kiện on-chain và SQLite để lưu trạng thái đọc. Giao diện chuông cần tích hợp polling và các endpoint trong [API_DOCS.md](API_DOCS.md#thông-báo-theo-ví). NOTIFICATION_START_BLOCK và NOTIFICATION_DB_PATH là cấu hình tùy chọn; xem tài liệu để biết cách vận hành và giới hạn khi chạy nhiều instance.
