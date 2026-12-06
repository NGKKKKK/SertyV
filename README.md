# SertyV

Ứng dụng phát hành, tra cứu và xác minh chứng chỉ học tập trên blockchain Ethereum.

## Quickstart cho dev: Hardhat local

Yêu cầu Node.js `>=22.13.0` và npm. Mở PowerShell tại thư mục repo, cài dependencies một lần:

```powershell
cd contracts
npm ci
cd ..\backend
npm ci
cd ..\frontend
npm ci
```

Sau đó mở **4 terminal PowerShell riêng**:

| Terminal | Lệnh | Mục đích |
|---|---|---|
| 1 | `cd contracts` rồi `npm run node:local` | Chạy blockchain Hardhat tại `http://127.0.0.1:8545`, chain ID `31337`. Giữ terminal mở. |
| 2 | `cd contracts` rồi `npm run deploy:local` | Build và deploy contract; tạo mã deployment riêng và lưu cùng địa chỉ trong file local bị gitignore. |
| 3 | `cd backend` rồi `npm run start:local` | Chạy API tại `http://localhost:3000`, kết nối đúng contract local vừa deploy. |
| 4 | `cd frontend` rồi `npm run dev -- --host localhost` | Chạy web tại `http://localhost:5173`. |

Kiểm tra backend: mở `http://localhost:3000/api/health`. Kết quả local cần có `chainId: 31337`. Chế độ này không sửa cấu hình Sepolia trong `backend/.env`.

### MetaMask và tài khoản local

Khi gửi giao dịch, frontend sẽ đề nghị thêm/chuyển MetaMask sang **Hardhat Local**:

- RPC URL: `http://127.0.0.1:8545`
- Chain ID: `31337`
- Currency: `ETH` (ETH giả trên local, không có giá trị ngoài node này)

Để đăng nhập admin, import **Account #0** bằng private key được in trong terminal Hardhat. Admin local mặc định là `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266`. Chỉ dùng private key Hardhat trên local; không dùng trên Sepolia hoặc mainnet.

### Flow demo

1. Chọn **Đăng ký → Đăng ký tổ chức**, kết nối ví tổ chức (ví dụ Account #1), nhập tên, email liên hệ và loại hình rồi xác nhận giao dịch. Tên/ví được ghi on-chain; email/loại hình chỉ lưu trong backend.
2. Đăng xuất/chuyển sang ví admin (Account #0), đăng nhập lại. Admin chỉ thấy danh sách tổ chức chờ xác minh và tổ chức đang được xác minh; chọn thao tác trên từng mục rồi xác nhận giao dịch.
3. Người nhận tạo tài khoản demo bằng email và mật khẩu (không xác minh hộp thư) để nhận ID `SV-…`. Các lần đăng nhập sau dùng mật khẩu, không cần ví. Chuyển về ví tổ chức đã xác minh, chọn cấp theo ID email để gửi chứng chỉ riêng tư; hoặc chọn địa chỉ ví theo luồng cũ.
4. Trên trang tổ chức, xem danh sách **Chứng chỉ đã cấp**; dùng mục **Tra cứu chứng chỉ đã cấp** ngay bên dưới để tìm theo địa chỉ ví hoặc ID `SV-…`. Chọn một chứng chỉ để xem chi tiết. Admin hoặc tổ chức cấp ban đầu có thể thu hồi chứng chỉ.

Đăng nhập chỉ yêu cầu ký message, không tốn gas. Các thao tác ghi được backend chuẩn bị thành transaction; MetaMask ký/gửi và yêu cầu xác nhận. ETH local không tốn tiền thật.

### Kiểm tra thay đổi trước khi commit

Chạy các kiểm tra tương ứng với phần code đã sửa:

```powershell
cd backend
npm test
cd ..\frontend
npm run lint
npm run build
```

`npm test` chạy backend integration tests với Hardhat node tạm thời. Frontend lint/build kiểm tra mã React và bản production. Không cần chạy lại các bước cài dependency sau lần đầu, trừ khi manifest thay đổi.

**Tài khoản email chỉ dành cho demo:** email không được xác minh và có thể là địa chỉ giả đúng định dạng. Không dùng flow này cho tài khoản hoặc dữ liệu thực tế.

**Lưu ý:** Hardhat node giữ trạng thái trong bộ nhớ. Khi tắt hoặc khởi động lại node, dữ liệu chain bị reset. Hãy chạy lại `npm run deploy:local` rồi khởi động lại backend; không cần sửa `.env`. Mỗi lần deploy tạo mã riêng; `start:local` đặt các DB phụ thuộc chain vào `backend/data/deployments/<mã-deployment>/`. Tài khoản email vẫn nằm trong `backend/data/accounts.sqlite` dùng chung. Restart backend trong cùng deployment dùng lại thư mục hiện tại; deploy lại tạo thư mục mới. Dữ liệu cũ không bị xóa. Có thể đổi thư mục gốc bằng `LOCAL_DEPLOYMENT_DATA_DIR` trong `backend/.env`. File `contracts/.local-deployment.json` được tạo tự động và gitignore.

## Địa chỉ admin đã deploy

| Mạng | Admin |
|---|---|
| Hardhat local (Account #0) | `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` |
| Sepolia | `0xc958562ee07de1be16a3f492dd38df23b0b86618` |

Hợp đồng gán ví deploy làm admin và không có chức năng đổi admin. Địa chỉ Sepolia thuộc deployment hiện tại; cần quyền sở hữu private key tương ứng để đăng nhập với vai trò admin. Không đưa private key vào README hoặc commit lên Git.

## Các phần của dự án

- `contracts/`: Solidity contract và cấu hình Hardhat.
- `backend/`: Express API đọc blockchain, xác thực ví/email-mật khẩu, lưu tài khoản email trong SQLite và chuẩn bị transaction.
- `frontend/`: giao diện React cho đăng nhập ví/email, tra cứu, đăng ký tổ chức, xác minh và quản lý chứng chỉ.

Đặc tả endpoint, cấu hình Sepolia và kiểm thử API: [backend/README.md](./backend/README.md).
