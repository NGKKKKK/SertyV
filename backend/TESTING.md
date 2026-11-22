# Kết quả kiểm tra backend - 22/11/2026

## Tự động trên local

- Smart contract: 42/42 test pass.
- Hardhat build: pass.
- TypeScript contracts (tsc --noEmit): pass sau khi cài lại đầy đủ dependency theo lockfile; không sửa mã nguồn Solidity hoặc cấu hình Hardhat.
- Backend npm test: 25/25 test pass (15 test tích hợp với contract thật trên Hardhat, 10 test lỗi/validation/security).
- Test tự khởi động node local, deploy, tạo dữ liệu và điều chỉnh thời gian. Chứng chỉ hết hạn, thu hồi, không hạn và còn hạn đều được kiểm tra thực tế trên node này.

## Sepolia

Đã kiểm tra chain ID 11155111 và bytecode tại 0x5855437E04893A5586Ab81e2129f0725d44E0201 bằng RPC công khai. certificateCount tại thời điểm kiểm tra: 0. Không phát hành hoặc gửi giao dịch lên Sepolia.

Postman collection chạy bằng Newman trên backend kết nối Sepolia: 9 HTTP request thực thi, 19 assertion pass, 0 failure. Năm request cần dữ liệu chứng chỉ được SKIP vì deployment chưa có chứng chỉ. Không coi các request bị skip là pass nghiệp vụ trên Sepolia.

Để hoàn tất nghiệm thu với dữ liệu Sepolia, chủ dự án cần tạo tổ chức verified và các chứng chỉ mẫu bằng ví của mình, rồi chạy lại collection. Backend không giữ private key hoặc tạo dữ liệu on-chain.

## Môi trường kiểm tra

Node.js 22.13.0 trên Windows. Trong môi trường sandbox của công cụ, sử dụng cache npm/Hardhat và một preload tương thích tài khoản Windows ở ngoài repo. Đây chỉ là cấu hình môi trường kiểm thử; mã backend không phụ thuộc preload này. Máy người dùng chạy bằng npm theo README.
