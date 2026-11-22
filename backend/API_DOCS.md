# API Certificate Issuer

Base URL mặc định: http://localhost:3000. Tiền tố /api. Input/output JSON, không yêu cầu đăng nhập. Backend chỉ đọc blockchain. POST verify là thao tác đọc, không phải giao dịch.

## Quy ước dữ liệu

- Địa chỉ kiểm tra bằng ethers.isAddress, trả dạng checksum với ethers.getAddress. Địa chỉ zero hợp lệ về cú pháp, nhưng chưa đăng ký thì 404.
- ID là số nguyên dương uint256 dạng chữ số, từ 1 đến 2^256-1. Body chấp nhận số JSON an toàn hoặc chuỗi; dùng chuỗi để tránh mất độ chính xác. ID trả về luôn là chuỗi. Các số dạng thập phân, số mũ, âm, zero và ngoài uint256 bị từ chối. Chuỗi có zero đầu được chuẩn hóa.
- Mốc thời gian gồm giây Unix (number) và trường hậu tố ISO (chuỗi ISO 8601 UTC), ví dụ issueDate và issueDateISO. Không hết hạn: expiryDate và expiryDateISO đều null, neverExpires=true.
- isValid phản ánh chưa thu hồi. isCurrentlyValid được lấy nguyên từ contract; không tính lại bằng Date.now(). status ưu tiên REVOKED nếu isValid=false, tiếp theo EXPIRED nếu isCurrentlyValid=false, còn lại VALID. Ngay giây expiryDate vẫn hợp lệ theo contract.
- Chứng chỉ thu hồi/hết hạn vẫn trả 200. Sai hash giá trị cũng trả 200 với hashMatches=false; chỉ hash sai định dạng trả 400.
- Tất cả response được đánh dấu no-store. Mỗi request có thể đọc block mới nhất khác nhau.

## GET /api/institution/:address

200:

```json
{
  "address": "0x0000000000000000000000000000000000000001",
  "name": "SertyV University",
  "isVerified": true,
  "dateRegistered": 1700000000,
  "dateRegisteredISO": "2023-11-14T22:13:20.000Z"
}
```

Ví chưa đăng ký (dateRegistered=0): 404 INSTITUTION_NOT_FOUND. Địa chỉ sai: 400 INVALID_ADDRESS.

## GET /api/certificate/:id

200, ví dụ minh họa (không phải dữ liệu Sepolia):

```json
{
  "id": "1",
  "studentName": "Nguyen Van A",
  "studentAddress": "0x0000000000000000000000000000000000000002",
  "issuerAddress": "0x0000000000000000000000000000000000000001",
  "issuerName": "SertyV University",
  "courseTitle": "Blockchain 101",
  "issueDate": 1700000000,
  "issueDateISO": "2023-11-14T22:13:20.000Z",
  "expiryDate": null,
  "expiryDateISO": null,
  "neverExpires": true,
  "isValid": true,
  "isCurrentlyValid": true,
  "status": "VALID",
  "certificateHash": "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
}
```

issuerName lấy từ institutions(issuerAddress), null nếu không có tổ chức/tên. CertificateNotFound của contract được ánh xạ thành 404 CERTIFICATE_NOT_FOUND; id=0 bị chặn trước RPC với 400 INVALID_CERTIFICATE_ID.

## POST /api/certificate/verify

Content-Type: application/json. Body:

```json
{ "certificateId": "1", "certificateHash": "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }
```

certificateId bắt buộc. certificateHash tùy chọn, đúng dạng 0x và 64 ký tự hex. Response phẳng gồm toàn bộ trường của GET certificate, thêm certificateId (chuỗi, cùng giá trị id). Chỉ khi gửi hash mới có hashMatches (boolean), so sánh không phân biệt hoa/thường của các chữ số hex. null không phải hash hợp lệ.

hashMatches chỉ đối chiếu chuỗi hash cung cấp với hash on-chain. Nó không tự đọc hoặc kiểm tra nội dung PDF, không chứng minh tài liệu tùy ý là thật. Nếu tự tính lại metadata hash thì phải dùng đúng keccak256(abi.encode(...)) theo contract hiện tại, không dùng SHA-256 của file.

## GET /api/student/:address/certificates?offset=0&limit=50

Query offset mặc định 0, số nguyên không âm an toàn. limit mặc định 50, từ 1 đến 100. Query lặp, dạng array, thập phân, âm hoặc ngoài giới hạn: 400 INVALID_PAGINATION.

200:

```json
{ "address": "0x0000000000000000000000000000000000000002", "total": 0, "offset": 0, "limit": 50, "certificates": [] }
```

Mỗi phần tử certificates có cùng schema GET certificate. Sắp theo ID tăng dần. total tính cả lịch sử hết hạn/thu hồi, không chỉ trang hiện tại. Ví chưa có chứng chỉ hoặc offset vượt cuối danh sách vẫn trả 200, certificates rỗng. Tối đa 10 worker đọc chứng chỉ; thêm giới hạn RPC dùng chung cho mọi request. Khi một lần đọc lỗi, trả lỗi cho toàn bộ request, không trả danh sách thiếu âm thầm.

## GET /api/health

200:

```json
{ "chainId": 11155111, "contractAddress": "0x5855437E04893A5586Ab81e2129f0725d44E0201", "certificateCount": "0", "latestBlock": 12345678 }
```

certificateCount dạng chuỗi. latestBlock dạng number. RPC không phản hồi hoặc timeout: 503 RPC_UNAVAILABLE. Kiểm tra chain/bytecode cũng được thực hiện trước khi server bắt đầu lắng nghe.

## Lỗi

```json
{ "error": { "code": "INVALID_CERTIFICATE_ID", "message": "A positive uint256 decimal identifier is required." } }
```

| HTTP | code | Ý nghĩa |
|---|---|---|
| 400 | INVALID_ADDRESS | Địa chỉ sai |
| 400 | INVALID_CERTIFICATE_ID | ID thiếu, sai hoặc vượt uint256 |
| 400 | INVALID_HASH | Hash sai cú pháp |
| 400 | INVALID_PAGINATION | offset/limit sai |
| 400 | INVALID_JSON | JSON không parse được |
| 404 | INSTITUTION_NOT_FOUND | Ví chưa đăng ký tổ chức |
| 404 | CERTIFICATE_NOT_FOUND | ID chưa được cấp |
| 404 | NOT_FOUND | Endpoint không có trong API |
| 413 | PAYLOAD_TOO_LARGE | Body quá 10 KB |
| 429 | RATE_LIMITED | Quá request/phút/IP; xem Retry-After và RateLimit headers |
| 503 | RPC_UNAVAILABLE | RPC không khả dụng, timeout hoặc hàng đợi đầy |
| 500 | INTERNAL_ERROR | Lỗi ngoài dự kiến, không lộ stack hoặc URL |

Ngoài các lỗi mở rộng INVALID_JSON, PAYLOAD_TOO_LARGE, NOT_FOUND, mã lỗi giữ đúng đặc tả. Không có endpoint đăng ký, verify tổ chức, phát hành hay thu hồi. Browser từ origin ngoài allowlist không nhận CORS permission; API vẫn công khai với các HTTP client.
