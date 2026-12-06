// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title CertificateIssuer
/// @notice Phát hành, lưu trữ và xác minh chứng chỉ trên blockchain.
contract CertificateIssuer {
    // ============================================================
    // Kiểu dữ liệu
    // ============================================================

    struct Institution {
        string name;
        bool isVerified;
        uint64 dateRegistered; // 0 = chưa đăng ký
    }

    struct Certificate {
        uint256 id;
        string studentName;
        address studentAddress;
        address issuerAddress;
        string courseTitle;
        uint64 issueDate;
        uint64 expiryDate; // 0 = không hết hạn
        bool isValid; // false khi bị thu hồi (KHÔNG phản ánh hết hạn)
        bytes32 certificateHash;
    }

    // ============================================================
    // Trạng thái
    // ============================================================

    /// @notice Thời hạn tối đa khi phát hành: 100 năm (tránh tràn khi ép kiểu uint64).
    uint256 public constant MAX_EXPIRY_DAYS = 36500;
    uint256 public constant USER_ID_CERTIFICATE_VERSION = 1;

    address public immutable admin;
    uint256 public certificateCount; // id đã cấp gần nhất; id đầu tiên là 1

    mapping(address => Institution) public institutions;
    mapping(uint256 => Certificate) private certificates;
    mapping(address => uint256[]) private studentCerts; // lịch sử id, không bao giờ xóa
    mapping(bytes32 => uint256) private activeCertOf; // khóa (issuer, student, course) => id
    mapping(uint256 => bool) public isUserIdCertificate;
    mapping(uint256 => bytes32) private userIdCommitments;

    // ============================================================
    // Events
    // ============================================================

    event InstitutionRegistered(address indexed institution, string name);
    event InstitutionVerified(address indexed institution);
    event InstitutionVerificationRevoked(address indexed institution);
    event CertificateIssued(
        uint256 indexed id,
        address indexed student,
        address indexed issuer,
        bytes32 certificateHash
    );
    event CertificateIssuedToUserId(
        uint256 indexed id,
        bytes32 indexed userIdCommitment,
        address indexed issuer,
        bytes32 certificateHash
    );
    event CertificateRevoked(uint256 indexed id, address indexed revokedBy);

    // ============================================================
    // Custom errors
    // ============================================================

    error NotAdmin();
    error NotVerifiedInstitution();
    error InstitutionAlreadyRegistered();
    error InstitutionNotRegistered();
    error InstitutionAlreadyVerified();
    error InstitutionNotVerified();
    error EmptyName();
    error EmptyStudentName();
    error EmptyCourseTitle();
    error InvalidStudentAddress();
    error ExpiryTooLong();
    error DuplicateActiveCertificate(uint256 existingId);
    error CertificateNotFound();
    error CertificateAlreadyRevoked();
    error NotAuthorizedToRevoke();
    error InvalidCommitment();

    // ============================================================
    // Modifiers
    // ============================================================

    modifier onlyAdmin() {
        if (msg.sender != admin) revert NotAdmin();
        _;
    }

    modifier onlyVerifiedInstitution() {
        if (!institutions[msg.sender].isVerified) revert NotVerifiedInstitution();
        _;
    }

    constructor() {
        admin = msg.sender;
    }

    // ============================================================
    // Quản lý tổ chức
    // ============================================================

    /// @notice Bất kỳ ví nào cũng có thể đăng ký; chưa được verify.
    function registerInstitution(string calldata institutionName) external {
        if (bytes(institutionName).length == 0) revert EmptyName();

        Institution storage inst = institutions[msg.sender];
        if (inst.dateRegistered != 0) revert InstitutionAlreadyRegistered();

        inst.name = institutionName;
        inst.isVerified = false;
        inst.dateRegistered = uint64(block.timestamp);

        emit InstitutionRegistered(msg.sender, institutionName);
    }

    /// @notice Admin xác nhận một tổ chức đã đăng ký.
    function verifyInstitution(address institution) external onlyAdmin {
        Institution storage inst = institutions[institution];
        if (inst.dateRegistered == 0) revert InstitutionNotRegistered();
        if (inst.isVerified) revert InstitutionAlreadyVerified();

        inst.isVerified = true;
        emit InstitutionVerified(institution);
    }

    /// @notice Admin gỡ quyền verify. Chứng chỉ cũ KHÔNG bị vô hiệu hóa.
    function revokeInstitutionVerification(address institution) external onlyAdmin {
        Institution storage inst = institutions[institution];
        if (inst.dateRegistered == 0) revert InstitutionNotRegistered();
        if (!inst.isVerified) revert InstitutionNotVerified();

        inst.isVerified = false;
        emit InstitutionVerificationRevoked(institution);
    }

    // ============================================================
    // Chứng chỉ
    // ============================================================

    /// @param expiryDays Số ngày hiệu lực; 0 = không hết hạn.
    function issueCertificate(
        address student,
        string memory studentName,
        string memory courseTitle,
        uint256 expiryDays
    ) external onlyVerifiedInstitution returns (uint256 id) {
        if (student == address(0)) revert InvalidStudentAddress();
        if (bytes(studentName).length == 0) revert EmptyStudentName();
        if (bytes(courseTitle).length == 0) revert EmptyCourseTitle();
        if (expiryDays > MAX_EXPIRY_DAYS) revert ExpiryTooLong();

        // Quy tắc 3: chỉ chặn nếu chứng chỉ trùng khóa còn hiệu lực thực sự
        bytes32 key = _activeKey(msg.sender, student, courseTitle);
        _requireNoActiveDuplicate(key);

        uint64 issueDate = uint64(block.timestamp);
        uint64 expiryDate = expiryDays == 0
            ? 0
            : uint64(block.timestamp + expiryDays * 1 days);

        // Quy tắc 1: id tăng dần từ 1, không bao giờ tái sử dụng
        id = ++certificateCount;

        Certificate storage c = certificates[id];
        c.id = id;
        c.studentName = studentName;
        c.studentAddress = student;
        c.issuerAddress = msg.sender;
        c.courseTitle = courseTitle;
        c.issueDate = issueDate;
        c.expiryDate = expiryDate;
        c.isValid = true;
        c.certificateHash = _computeHash(
            id,
            studentName,
            student,
            msg.sender,
            courseTitle,
            issueDate,
            expiryDate
        );

        studentCerts[student].push(id);
        activeCertOf[key] = id;

        emit CertificateIssued(id, student, msg.sender, c.certificateHash);
    }

    /// @notice Issues a certificate for an email account without putting its ID or details on-chain.
    function issueCertificateToUserId(
        bytes32 userIdCommitment,
        bytes32 certificateHash,
        uint256 expiryDays
    ) external onlyVerifiedInstitution returns (uint256 id) {
        if (userIdCommitment == bytes32(0) || certificateHash == bytes32(0)) {
            revert InvalidCommitment();
        }
        if (expiryDays > MAX_EXPIRY_DAYS) revert ExpiryTooLong();

        uint64 issueDate = uint64(block.timestamp);
        uint64 expiryDate = expiryDays == 0
            ? 0
            : uint64(block.timestamp + expiryDays * 1 days);

        id = ++certificateCount;
        Certificate storage c = certificates[id];
        c.id = id;
        c.issuerAddress = msg.sender;
        c.issueDate = issueDate;
        c.expiryDate = expiryDate;
        c.isValid = true;
        c.certificateHash = certificateHash;
        isUserIdCertificate[id] = true;
        userIdCommitments[id] = userIdCommitment;

        emit CertificateIssuedToUserId(id, userIdCommitment, msg.sender, certificateHash);
    }

    function getUserIdCommitment(uint256 id) external view returns (bytes32) {
        _getCertificate(id);
        if (!isUserIdCertificate[id]) revert InvalidCommitment();
        return userIdCommitments[id];
    }

    /// @notice Xem chứng chỉ và trạng thái hiệu lực TẠI THỜI ĐIỂM GỌI (Quy tắc 2).
    function verifyCertificate(uint256 id)
        external
        view
        returns (Certificate memory cert, bool isCurrentlyValid)
    {
        Certificate storage c = _getCertificate(id);
        cert = c;
        isCurrentlyValid = _isCurrentlyValid(c);
    }

    /// @notice Issuer gốc hoặc admin thu hồi chứng chỉ. Issuer mất verify vẫn thu hồi được.
    function revokeCertificate(uint256 id) external {
        Certificate storage c = _getCertificate(id);

        if (msg.sender != c.issuerAddress && msg.sender != admin) {
            revert NotAuthorizedToRevoke();
        }
        if (!c.isValid) revert CertificateAlreadyRevoked();

        c.isValid = false;

        // Quy tắc 4: chỉ xóa khóa nếu nó vẫn trỏ đúng id đang thu hồi
        bytes32 key = _activeKey(c.issuerAddress, c.studentAddress, c.courseTitle);
        if (activeCertOf[key] == id) {
            delete activeCertOf[key];
        }

        emit CertificateRevoked(id, msg.sender);
    }

    /// @notice Toàn bộ lịch sử id của sinh viên (kể cả đã thu hồi / hết hạn).
    function getStudentCertificates(address student)
        external
        view
        returns (uint256[] memory)
    {
        return studentCerts[student];
    }

    // ============================================================
    // Hàm nội bộ
    // ============================================================

    function _getCertificate(uint256 id) internal view returns (Certificate storage) {
        if (id == 0 || id > certificateCount) revert CertificateNotFound();
        return certificates[id];
    }

    /// @dev Quy tắc 2.
    function _isCurrentlyValid(Certificate storage c) internal view returns (bool) {
        return c.isValid && (c.expiryDate == 0 || block.timestamp <= c.expiryDate);
    }

    function _requireNoActiveDuplicate(bytes32 key) internal view {
        uint256 existing = activeCertOf[key];
        if (existing != 0 && _isCurrentlyValid(certificates[existing])) {
            revert DuplicateActiveCertificate(existing);
        }
    }

    function _activeKey(
        address issuer,
        address student,
        string memory courseTitle
    ) internal pure returns (bytes32) {
        return keccak256(abi.encode(issuer, student, courseTitle));
    }

    function _computeHash(
        uint256 id,
        string memory studentName,
        address student,
        address issuer,
        string memory courseTitle,
        uint64 issueDate,
        uint64 expiryDate
    ) internal pure returns (bytes32) {
        return
            keccak256(
                abi.encode(id, studentName, student, issuer, courseTitle, issueDate, expiryDate)
            );
    }
}