import { expect } from "chai";
import { network } from "hardhat";
import { AbiCoder, keccak256 } from "ethers";

// Hardhat 3: network.create() thay cho network.connect() (đã deprecated)
const { ethers } = await network.create();

const DAY = 24 * 60 * 60;

// ---------- Hàm hỗ trợ thao tác thời gian của mạng Hardhat ----------
async function increaseTime(seconds: number) {
  await ethers.provider.send("evm_increaseTime", [seconds]);
  await ethers.provider.send("evm_mine", []);
}

async function setNextBlockTimestamp(ts: number) {
  await ethers.provider.send("evm_setNextBlockTimestamp", [ts]);
}

describe("CertificateIssuer", function () {
  let contract: any;
  let admin: any, schoolA: any, schoolB: any, student: any, stranger: any;

  beforeEach(async function () {
    [admin, schoolA, schoolB, student, stranger] = await ethers.getSigners();
    contract = await ethers.deployContract("CertificateIssuer"); // signer đầu tiên = admin
  });

  // ---------- Hàm hỗ trợ nghiệp vụ ----------
  async function registerAndVerify(school: any, name: string) {
    await contract.connect(school).registerInstitution(name);
    await contract.connect(admin).verifyInstitution(school.address);
  }

  async function issue(school: any, course = "Blockchain 101", days = 30) {
    return contract
      .connect(school)
      .issueCertificate(student.address, "Nguyen Van A", course, days);
  }

  async function getCert(id: number) {
    const [cert, isCurrentlyValid] = await contract.verifyCertificate(id);
    return { cert, isCurrentlyValid };
  }

  // ============================================================
  describe("Triển khai", function () {
    it("đặt deployer làm admin và bộ đếm bằng 0", async function () {
      expect(await contract.admin()).to.equal(admin.address);
      expect(await contract.certificateCount()).to.equal(0n);
    });
  });

  // ============================================================
  describe("registerInstitution", function () {
    it("đăng ký thành công, chưa được verify, và phát event", async function () {
      await expect(contract.connect(schoolA).registerInstitution("School A"))
        .to.emit(contract, "InstitutionRegistered")
        .withArgs(schoolA.address, "School A");

      const inst = await contract.institutions(schoolA.address);
      expect(inst.name).to.equal("School A");
      expect(inst.isVerified).to.equal(false);
      expect(inst.dateRegistered).to.be.greaterThan(0n);
    });

    it("từ chối đăng ký lần hai", async function () {
      await contract.connect(schoolA).registerInstitution("School A");
      await expect(
        contract.connect(schoolA).registerInstitution("School A again"),
      ).to.be.revertedWithCustomError(contract, "InstitutionAlreadyRegistered");
    });

    it("từ chối tên rỗng", async function () {
      await expect(
        contract.connect(schoolA).registerInstitution(""),
      ).to.be.revertedWithCustomError(contract, "EmptyName");
    });
  });

  // ============================================================
  describe("verifyInstitution", function () {
    beforeEach(async function () {
      await contract.connect(schoolA).registerInstitution("School A");
    });

    it("admin verify thành công và phát event", async function () {
      await expect(contract.connect(admin).verifyInstitution(schoolA.address))
        .to.emit(contract, "InstitutionVerified")
        .withArgs(schoolA.address);
      expect(
        (await contract.institutions(schoolA.address)).isVerified,
      ).to.equal(true);
    });

    it("không phải admin thì bị từ chối", async function () {
      await expect(
        contract.connect(stranger).verifyInstitution(schoolA.address),
      ).to.be.revertedWithCustomError(contract, "NotAdmin");
    });

    it("tổ chức chưa đăng ký thì bị từ chối", async function () {
      await expect(
        contract.connect(admin).verifyInstitution(stranger.address),
      ).to.be.revertedWithCustomError(contract, "InstitutionNotRegistered");
    });

    it("verify lần hai thì bị từ chối", async function () {
      await contract.connect(admin).verifyInstitution(schoolA.address);
      await expect(
        contract.connect(admin).verifyInstitution(schoolA.address),
      ).to.be.revertedWithCustomError(contract, "InstitutionAlreadyVerified");
    });
  });

  // ============================================================
  describe("revokeInstitutionVerification", function () {
    beforeEach(async function () {
      await registerAndVerify(schoolA, "School A");
    });

    it("admin gỡ verify thành công và phát event", async function () {
      await expect(
        contract.connect(admin).revokeInstitutionVerification(schoolA.address),
      )
        .to.emit(contract, "InstitutionVerificationRevoked")
        .withArgs(schoolA.address);
      expect(
        (await contract.institutions(schoolA.address)).isVerified,
      ).to.equal(false);
    });

    it("không phải admin thì bị từ chối", async function () {
      await expect(
        contract
          .connect(stranger)
          .revokeInstitutionVerification(schoolA.address),
      ).to.be.revertedWithCustomError(contract, "NotAdmin");
    });

    it("tổ chức chưa đăng ký thì bị từ chối", async function () {
      await expect(
        contract.connect(admin).revokeInstitutionVerification(stranger.address),
      ).to.be.revertedWithCustomError(contract, "InstitutionNotRegistered");
    });

    it("tổ chức chưa được verify thì bị từ chối", async function () {
      await contract.connect(schoolB).registerInstitution("School B");
      await expect(
        contract.connect(admin).revokeInstitutionVerification(schoolB.address),
      ).to.be.revertedWithCustomError(contract, "InstitutionNotVerified");
    });

    it("sau khi bị gỡ thì không thể phát hành nữa", async function () {
      await contract
        .connect(admin)
        .revokeInstitutionVerification(schoolA.address);
      await expect(issue(schoolA)).to.be.revertedWithCustomError(
        contract,
        "NotVerifiedInstitution",
      );
    });
  });

  // ============================================================
  describe("issueCertificate", function () {
    beforeEach(async function () {
      await registerAndVerify(schoolA, "School A");
    });

    it("tổ chức chưa verify thì bị từ chối", async function () {
      await expect(issue(stranger)).to.be.revertedWithCustomError(
        contract,
        "NotVerifiedInstitution",
      );
    });

    it("tổ chức đã đăng ký nhưng chưa verify thì bị từ chối", async function () {
      await contract.connect(schoolB).registerInstitution("School B");
      await expect(issue(schoolB)).to.be.revertedWithCustomError(
        contract,
        "NotVerifiedInstitution",
      );
    });

    it("từ chối địa chỉ sinh viên bằng 0", async function () {
      await expect(
        contract
          .connect(schoolA)
          .issueCertificate(ethers.ZeroAddress, "X", "Course", 30),
      ).to.be.revertedWithCustomError(contract, "InvalidStudentAddress");
    });

    it("từ chối tên sinh viên rỗng", async function () {
      await expect(
        contract
          .connect(schoolA)
          .issueCertificate(student.address, "", "Course", 30),
      ).to.be.revertedWithCustomError(contract, "EmptyStudentName");
    });

    it("từ chối tên khóa học rỗng", async function () {
      await expect(
        contract
          .connect(schoolA)
          .issueCertificate(student.address, "X", "", 30),
      ).to.be.revertedWithCustomError(contract, "EmptyCourseTitle");
    });

    it("từ chối thời hạn quá 36500 ngày", async function () {
      await expect(
        issue(schoolA, "Course", 36501),
      ).to.be.revertedWithCustomError(contract, "ExpiryTooLong");
    });

    it("phát hành thành công: id đầu tiên là 1, lưu đúng dữ liệu, phát event", async function () {
      await expect(issue(schoolA))
        .to.emit(contract, "CertificateIssued")
        .withArgs(1n, student.address, schoolA.address, (h: string) =>
          /^0x[0-9a-f]{64}$/.test(h),
        );

      const { cert, isCurrentlyValid } = await getCert(1);
      expect(cert.id).to.equal(1n);
      expect(cert.studentName).to.equal("Nguyen Van A");
      expect(cert.studentAddress).to.equal(student.address);
      expect(cert.issuerAddress).to.equal(schoolA.address);
      expect(cert.courseTitle).to.equal("Blockchain 101");
      expect(cert.isValid).to.equal(true);
      expect(cert.expiryDate - cert.issueDate).to.equal(BigInt(30 * DAY));
      expect(isCurrentlyValid).to.equal(true);
      expect(await contract.certificateCount()).to.equal(1n);
    });

    it("expiryDays = 0 nghĩa là không hết hạn", async function () {
      await issue(schoolA, "Forever", 0);
      const { cert } = await getCert(1);
      expect(cert.expiryDate).to.equal(0n);

      await increaseTime(3650 * DAY); // 10 năm sau
      const { isCurrentlyValid } = await getCert(1);
      expect(isCurrentlyValid).to.equal(true);
    });

    it("id tăng dần và được ghi vào lịch sử của sinh viên", async function () {
      await issue(schoolA, "Course 1");
      await issue(schoolA, "Course 2");
      const ids = await contract.getStudentCertificates(student.address);
      expect([...ids].map(Number)).to.deep.equal([1, 2]);
    });

    it("certificateHash khớp với keccak256(abi.encode(...)) tính lại bên ngoài", async function () {
      await issue(schoolA);
      const { cert } = await getCert(1);
      const expected = keccak256(
        AbiCoder.defaultAbiCoder().encode(
          [
            "uint256",
            "string",
            "address",
            "address",
            "string",
            "uint64",
            "uint64",
          ],
          [
            cert.id,
            cert.studentName,
            cert.studentAddress,
            cert.issuerAddress,
            cert.courseTitle,
            cert.issueDate,
            cert.expiryDate,
          ],
        ),
      );
      expect(cert.certificateHash).to.equal(expected);
    });
  });

  describe("issueCertificateToUserId", function () {
    beforeEach(async function () {
      await registerAndVerify(schoolA, "School A");
    });

    it("stores only opaque commitments for an email user", async function () {
      const userIdCommitment = keccak256("0x1234");
      const certificateHash = keccak256("0xabcd");
      await expect(
        contract.connect(schoolA).issueCertificateToUserId(userIdCommitment, certificateHash, 30),
      )
        .to.emit(contract, "CertificateIssuedToUserId")
        .withArgs(1n, userIdCommitment, schoolA.address, certificateHash);

      const [cert, isCurrentlyValid] = await contract.verifyCertificate(1);
      expect(cert.studentName).to.equal("");
      expect(cert.studentAddress).to.equal(ethers.ZeroAddress);
      expect(cert.courseTitle).to.equal("");
      expect(cert.issuerAddress).to.equal(schoolA.address);
      expect(cert.certificateHash).to.equal(certificateHash);
      expect(await contract.isUserIdCertificate(1)).to.equal(true);
      expect(await contract.getUserIdCommitment(1)).to.equal(userIdCommitment);
      expect(isCurrentlyValid).to.equal(true);
    });

    it("requires a verified issuer and non-zero commitments", async function () {
      await expect(
        contract.connect(stranger).issueCertificateToUserId(keccak256("0x12"), keccak256("0x34"), 0),
      ).to.be.revertedWithCustomError(contract, "NotVerifiedInstitution");
      await expect(
        contract.connect(schoolA).issueCertificateToUserId(ethers.ZeroHash, keccak256("0x34"), 0),
      ).to.be.revertedWithCustomError(contract, "InvalidCommitment");
      await expect(
        contract.connect(schoolA).issueCertificateToUserId(keccak256("0x12"), ethers.ZeroHash, 0),
      ).to.be.revertedWithCustomError(contract, "InvalidCommitment");
    });

    it("allows the issuing institution or admin to revoke it", async function () {
      await contract.connect(schoolA).issueCertificateToUserId(keccak256("0x12"), keccak256("0x34"), 0);
      await expect(contract.connect(stranger).revokeCertificate(1))
        .to.be.revertedWithCustomError(contract, "NotAuthorizedToRevoke");
      await contract.connect(schoolA).revokeCertificate(1);
      const [cert, isCurrentlyValid] = await contract.verifyCertificate(1);
      expect(cert.isValid).to.equal(false);
      expect(isCurrentlyValid).to.equal(false);
    });
  });

  // ============================================================
  describe("Chống cấp trùng (Quy tắc 3)", function () {
    beforeEach(async function () {
      await registerAndVerify(schoolA, "School A");
    });

    it("chặn cùng (issuer, student, course) khi chứng chỉ cũ còn hiệu lực", async function () {
      await issue(schoolA);
      await expect(issue(schoolA))
        .to.be.revertedWithCustomError(contract, "DuplicateActiveCertificate")
        .withArgs(1n);
    });

    it("cho phép khóa học khác", async function () {
      await issue(schoolA, "Course 1");
      await expect(issue(schoolA, "Course 2")).to.not.revert(ethers);
    });

    it("cho phép tổ chức khác cấp cùng khóa học cho cùng sinh viên", async function () {
      await registerAndVerify(schoolB, "School B");
      await issue(schoolA);
      await expect(issue(schoolB)).to.not.revert(ethers);
    });

    it("cho phép cấp lại sau khi chứng chỉ cũ hết hạn", async function () {
      await issue(schoolA);
      await increaseTime(31 * DAY);
      await expect(issue(schoolA)).to.not.revert(ethers);
      expect(await contract.certificateCount()).to.equal(2n);
    });

    it("biên thời gian: còn hiệu lực đúng giây expiryDate, hết hiệu lực sau 1 giây", async function () {
      await issue(schoolA, "Boundary", 1);
      const { cert } = await getCert(1);
      const expiry = Number(cert.expiryDate);

      // Block được đào đúng tại expiryDate: chứng chỉ vẫn hợp lệ => bị chặn trùng
      await setNextBlockTimestamp(expiry);
      await expect(issue(schoolA, "Boundary", 1)).to.be.revertedWithCustomError(
        contract,
        "DuplicateActiveCertificate",
      );

      // Block được đào tại expiryDate + 1: đã hết hạn => được cấp lại
      await setNextBlockTimestamp(expiry + 1);
      await expect(issue(schoolA, "Boundary", 1)).to.not.revert(ethers);
    });
  });

  // ============================================================
  describe("verifyCertificate (Quy tắc 2)", function () {
    beforeEach(async function () {
      await registerAndVerify(schoolA, "School A");
    });

    it("id = 0 hoặc id chưa tồn tại thì revert", async function () {
      await expect(contract.verifyCertificate(0)).to.be.revertedWithCustomError(
        contract,
        "CertificateNotFound",
      );
      await expect(
        contract.verifyCertificate(99),
      ).to.be.revertedWithCustomError(contract, "CertificateNotFound");
    });

    it("hợp lệ trước hạn, không hợp lệ sau hạn (isValid vẫn là true)", async function () {
      await issue(schoolA); // hạn 30 ngày

      await increaseTime(29 * DAY);
      expect((await getCert(1)).isCurrentlyValid).to.equal(true);

      await increaseTime(2 * DAY); // tổng 31 ngày
      const { cert, isCurrentlyValid } = await getCert(1);
      expect(isCurrentlyValid).to.equal(false);
      expect(cert.isValid).to.equal(true); // isValid chỉ phản ánh việc thu hồi
    });

    it("không hợp lệ sau khi bị thu hồi", async function () {
      await issue(schoolA);
      await contract.connect(schoolA).revokeCertificate(1);
      const { cert, isCurrentlyValid } = await getCert(1);
      expect(cert.isValid).to.equal(false);
      expect(isCurrentlyValid).to.equal(false);
    });
  });

  // ============================================================
  describe("revokeCertificate (Quy tắc 4, 5)", function () {
    beforeEach(async function () {
      await registerAndVerify(schoolA, "School A");
      await issue(schoolA);
    });

    it("issuer gốc thu hồi thành công và phát event", async function () {
      await expect(contract.connect(schoolA).revokeCertificate(1))
        .to.emit(contract, "CertificateRevoked")
        .withArgs(1n, schoolA.address);
      expect((await getCert(1)).cert.isValid).to.equal(false);
    });

    it("admin thu hồi được chứng chỉ của tổ chức bất kỳ", async function () {
      await expect(contract.connect(admin).revokeCertificate(1))
        .to.emit(contract, "CertificateRevoked")
        .withArgs(1n, admin.address);
    });

    it("người lạ không thu hồi được", async function () {
      await expect(
        contract.connect(stranger).revokeCertificate(1),
      ).to.be.revertedWithCustomError(contract, "NotAuthorizedToRevoke");
    });

    it("tổ chức khác (dù đã verify) không thu hồi được", async function () {
      await registerAndVerify(schoolB, "School B");
      await expect(
        contract.connect(schoolB).revokeCertificate(1),
      ).to.be.revertedWithCustomError(contract, "NotAuthorizedToRevoke");
    });

    it("sinh viên không tự thu hồi được", async function () {
      await expect(
        contract.connect(student).revokeCertificate(1),
      ).to.be.revertedWithCustomError(contract, "NotAuthorizedToRevoke");
    });

    it("thu hồi hai lần thì bị từ chối", async function () {
      await contract.connect(schoolA).revokeCertificate(1);
      await expect(
        contract.connect(schoolA).revokeCertificate(1),
      ).to.be.revertedWithCustomError(contract, "CertificateAlreadyRevoked");
    });

    it("id không tồn tại thì bị từ chối", async function () {
      await expect(
        contract.connect(schoolA).revokeCertificate(99),
      ).to.be.revertedWithCustomError(contract, "CertificateNotFound");
    });

    it("thu hồi rồi cấp lại: sinh id MỚI, lịch sử giữ cả hai", async function () {
      await contract.connect(schoolA).revokeCertificate(1);
      await issue(schoolA); // cùng khóa

      const ids = await contract.getStudentCertificates(student.address);
      expect([...ids].map(Number)).to.deep.equal([1, 2]);
      expect((await getCert(1)).isCurrentlyValid).to.equal(false);
      expect((await getCert(2)).isCurrentlyValid).to.equal(true);
    });

    it("issuer bị gỡ verify vẫn thu hồi được chứng chỉ của mình", async function () {
      await contract
        .connect(admin)
        .revokeInstitutionVerification(schoolA.address);
      await expect(
        contract.connect(schoolA).revokeCertificate(1),
      ).to.not.revert(ethers);
    });

    it("chứng chỉ cũ vẫn hợp lệ khi issuer bị gỡ verify", async function () {
      await contract
        .connect(admin)
        .revokeInstitutionVerification(schoolA.address);
      expect((await getCert(1)).isCurrentlyValid).to.equal(true);
    });

    it("Quy tắc 4: thu hồi chứng chỉ cũ KHÔNG được xóa nhầm khóa của chứng chỉ mới", async function () {
      // #1 đã được cấp ở beforeEach (hạn 30 ngày)
      await increaseTime(31 * DAY); // #1 hết hạn (isValid vẫn true)
      await issue(schoolA); // cấp lại => #2, khóa trỏ về 2
      await contract.connect(admin).revokeCertificate(1); // thu hồi #1

      // #2 vẫn hợp lệ => cấp tiếp phải bị chặn, và báo trùng với #2
      await expect(issue(schoolA))
        .to.be.revertedWithCustomError(contract, "DuplicateActiveCertificate")
        .withArgs(2n);
    });
  });
});
