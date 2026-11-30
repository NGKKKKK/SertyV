# SertyV Frontend

Giao diện React + Vite cho tra cứu và quản lý chứng chỉ CertificateIssuer. Frontend gọi backend HTTP và dùng ví EVM được inject trong trình duyệt (ví dụ MetaMask) để ký đăng nhập và giao dịch.

## Chạy giao diện

Yêu cầu Node.js `>=22.13.0`. Từ thư mục repo:

```powershell
cd frontend
npm ci
npm run dev -- --host localhost
```

Mở http://localhost:5173. Backend phải chạy tại http://localhost:3000; kiểm tra `http://localhost:3000/api/health`.

Mặc định frontend dùng backend tại `http://localhost:3000`. Để đổi địa chỉ, tạo `frontend/.env.local` từ file `.env.example` rồi đặt `VITE_API_URL` thành **origin backend**, không thêm `/api`:

```env
VITE_API_URL=http://localhost:3000
```

Backend phải cho phép đúng frontend origin trong `CORS_ORIGIN`. Dùng `http://localhost:5173` thay vì `http://127.0.0.1:5173` nếu backend chỉ cấu hình origin mặc định.

## Dùng Hardhat local

Đây là lựa chọn phù hợp để phát triển/demo, không cần ETH testnet hay trả phí thật. Chạy các lệnh sau trong những terminal riêng:

1. `contracts`: `npm run node:local` — giữ node chạy tại `http://127.0.0.1:8545`.
2. `contracts`: `npm run deploy:local` — build và deploy contract.
3. `backend`: `npm run start:local` — kết nối contract local, chain ID `31337`.
4. `frontend`: `npm run dev -- --host localhost`.

Khi gửi giao dịch đầu tiên, MetaMask sẽ đề nghị thêm/chuyển sang **Hardhat Local**:

- RPC: `http://127.0.0.1:8545`
- Chain ID: `31337`
- Currency: `ETH`

Hardhat in các tài khoản test trong terminal. Account #0 là admin local mặc định (`0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266`); cần import tài khoản đó vào MetaMask để dùng quyền admin. Chỉ dùng private key Hardhat trên local, không dùng trên Sepolia/mainnet.

Node local reset toàn bộ dữ liệu khi tắt. Sau khi khởi động node lại, deploy lại contract rồi khởi động backend. Nếu MetaMask báo nonce quá cao sau khi node reset, xóa activity/nonce data của account trên mạng Hardhat Local rồi thử lại.

## Flow chức năng

- **Tra cứu công khai:** chứng chỉ theo mã/hash; thông tin tổ chức; lịch sử chứng chỉ theo địa chỉ sinh viên.
- **Đăng nhập:** bấm **Đăng nhập ví**, chọn tài khoản MetaMask và ký challenge. Ký thông điệp không tốn gas.
- **Đăng ký tổ chức:** tài khoản tổ chức đăng nhập và gửi giao dịch đăng ký.
- **Xác minh tổ chức:** admin đăng nhập, nhập địa chỉ tổ chức và xác nhận giao dịch.
- **Cấp chứng chỉ:** tổ chức đã xác minh đăng nhập, nhập dữ liệu sinh viên và xác nhận giao dịch.
- **Thu hồi:** admin hoặc tổ chức phát hành ban đầu có thể thu hồi chứng chỉ.

Backend chỉ chuẩn bị transaction; MetaMask ký, gửi và chờ xác nhận trên chain. Vai trò được đọc từ contract. Đổi tài khoản MetaMask thì cần đăng nhập lại.

## Kiểm tra

```powershell
npm run build
npm run lint
```

Chi tiết quickstart cả dự án và quy trình demo: [README gốc](../README.md). Cấu hình backend, endpoint và test: [backend README](../backend/README.md).
