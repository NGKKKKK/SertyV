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

Node local reset toàn bộ dữ liệu chain khi tắt. Sau khi khởi động node lại, deploy lại contract rồi khởi động backend. `start:local` đặt metadata chứng chỉ, hồ sơ tổ chức và thông báo trong `backend/data/deployments/<deployment-id>/`; tài khoản email vẫn dùng chung ở `backend/data/accounts.sqlite`. Có thể đổi thư mục gốc bằng `LOCAL_DEPLOYMENT_DATA_DIR` trong `backend/.env`. Nếu MetaMask báo nonce quá cao sau khi node reset, xóa activity/nonce data của account trên mạng Hardhat Local rồi thử lại.

## Flow chức năng

- **Tra cứu công khai:** chứng chỉ theo mã/hash; thông tin tổ chức; lịch sử chứng chỉ theo địa chỉ sinh viên.
- **Đăng nhập người dùng:** chọn MetaMask để kết nối và ký challenge, hoặc email để đăng nhập bằng mật khẩu.
- **Đăng nhập tổ chức:** kết nối ví trực tiếp; ví cần được đăng ký on-chain.
- **Đăng ký người dùng demo:** đăng ký bằng email và mật khẩu, không xác minh hộp thư. ID `SV-…` được tạo ngẫu nhiên; tài khoản này chỉ có quyền xem chứng chỉ đã cấp cho ID của mình.
- **Đăng ký tổ chức:** kết nối/xác thực ví, nhập tên, email liên hệ và loại tổ chức rồi gửi yêu cầu. Tên và ví được ghi on-chain; email và loại hình lưu riêng trong `ORGANIZATION_DB_PATH` và chỉ admin xem được.
- **Quản trị tổ chức:** admin có giao diện riêng chỉ gồm danh sách yêu cầu chờ xác minh và danh sách tổ chức đang được xác minh để gỡ quyền. Danh sách cập nhật tự động; gỡ quyền không ảnh hưởng chứng chỉ đã cấp.
- **Cấp chứng chỉ:** tổ chức đã xác minh đăng nhập, chọn người nhận theo địa chỉ ví hoặc ID email rồi xác nhận giao dịch. Với ID email, metadata được lưu trong SQLite và contract chỉ nhận commitment đã salt; backend xác minh receipt trước khi liên kết chứng chỉ vào tài khoản.
- **Thu hồi:** admin hoặc tổ chức phát hành ban đầu có thể thu hồi chứng chỉ.
- **Thông báo:** chuông trong thanh điều hướng tự cập nhật mỗi 15 giây khi đăng nhập, hiển thị sự kiện đăng ký/xác minh tổ chức và cấp chứng chỉ; có thể đánh dấu đã đọc hoặc mở chứng chỉ được cấp. Khi backend đang đồng bộ lịch sử blockchain, tiếp tục mở phiên để nhận các sự kiện còn lại.

Backend chỉ chuẩn bị transaction; MetaMask ký, gửi và chờ xác nhận trên chain. Vai trò được đọc từ contract. Đổi tài khoản MetaMask thì cần đăng nhập lại.

Tài khoản email không xác minh địa chỉ và chỉ dành cho demo; không dùng với tài khoản hoặc dữ liệu thực tế. Đăng ký không cần SMTP. Sau khi đăng nhập, tài khoản email cũng thấy chuông thông báo cho chứng chỉ được cấp theo ID của họ. Cần deploy contract mới sau thay đổi này. API tra cứu công khai không trả metadata của chứng chỉ ID email; người nhận đăng nhập email để xem.

## Kiểm tra

```powershell
npm run build
npm run lint
```

Chi tiết quickstart cả dự án và quy trình demo: [README gốc](../README.md). Cấu hình backend, endpoint và test: [backend README](../backend/README.md).
