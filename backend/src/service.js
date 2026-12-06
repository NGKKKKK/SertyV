import { AbiCoder, keccak256 } from 'ethers';
import { ApiError } from './errors.js';
import * as format from './utils/format.js';
const coder = AbiCoder.defaultAbiCoder();
export function createService(web3, emailAccounts, notifications) {
  async function certificate(id) {
    if (await web3.isUserIdCertificate(id)) throw new ApiError(404, 'CERTIFICATE_NOT_FOUND', 'Certificate not found.');
    const [cert, valid] = await web3.certificate(id);
    const issuer = await web3.institution(cert.issuerAddress);
    return format.certificate(cert, valid, issuer.dateRegistered === 0n ? null : issuer.name);
  }
  async function emailCertificate(record, includeVerificationSalts = false) {
    if (!record) throw new ApiError(409, 'CERTIFICATE_METADATA_UNAVAILABLE', 'Email certificate metadata is unavailable.');
    const id = BigInt(record.certificate_id);
    const [cert, valid] = await web3.certificate(id);
    const onChainUserIdCommitment = await web3.userIdCommitment(id);
    const expectedUserIdCommitment = keccak256(coder.encode(
      ['string', 'bytes32'],
      [record.user_id, '0x' + record.user_id_salt],
    ));
    const expectedCertificateHash = keccak256(coder.encode(
      ['string', 'string', 'string', 'address', 'uint256', 'bytes32'],
      [record.user_id, record.student_name, record.course_title, record.issuer_address, record.expiry_days, '0x' + record.content_salt],
    ));
    if (
      !(await web3.isUserIdCertificate(id))
      || onChainUserIdCommitment.toLowerCase() !== record.user_id_commitment.toLowerCase()
      || expectedUserIdCommitment.toLowerCase() !== record.user_id_commitment.toLowerCase()
      || expectedCertificateHash.toLowerCase() !== cert.certificateHash.toLowerCase()
    ) {
      throw new ApiError(409, 'CERTIFICATE_METADATA_INTEGRITY_FAILED', 'Certificate metadata does not match its blockchain commitment.');
    }
    const issuer = await web3.institution(cert.issuerAddress);
    return {
      ...format.certificate(cert, valid, issuer.dateRegistered === 0n ? null : issuer.name),
      studentId: record.user_id,
      studentName: record.student_name,
      studentAddress: null,
      courseTitle: record.course_title,
      userIdCommitment: record.user_id_commitment,
      ...(includeVerificationSalts ? {
        verificationSalts: { userId: record.user_id_salt, content: record.content_salt },
      } : {}),
    };
  }
  return {
    async institution(address) {
      const inst = await web3.institution(address);
      if (inst.dateRegistered === 0n) throw new ApiError(404, 'INSTITUTION_NOT_FOUND', 'Institution not found.');
      return format.institution(address, inst);
    },
    certificate,
    async student(address, offset, limit) {
      const ids = [...await web3.studentIds(address)].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
      const selected = ids.slice(offset, offset + limit);
      const certificates = new Array(selected.length);
      let next = 0;
      await Promise.all(Array.from({ length: Math.min(10, selected.length) }, async () => {
        while (next < selected.length) { const i = next++; certificates[i] = await certificate(selected[i]); }
      }));
      return { address, total: ids.length, offset, limit, certificates };
    },
    async accountCertificates(userId) {
      const records = emailAccounts.certificatesForUser(userId);
      const certificates = await Promise.all(records.map(record => emailCertificate(record, true)));
      return { userId, total: certificates.length, certificates };
    },
    async issuedCertificates(address, offset, limit, recipientFilter) {
      const page = await notifications.issuedBy(address, offset, limit, recipientFilter);
      const emailRecords = new Map(emailAccounts.certificatesForIssuer(address)
        .map(record => [record.certificate_id, record]));
      const certificates = await Promise.all(page.issuances.map(issuance => (
        issuance.data.recipientType === 'email'
          ? emailCertificate(emailRecords.get(String(issuance.data.certificateId)))
          : certificate(issuance.data.certificateId)
      )));
      return { ...page, certificates };
    },
    health: () => web3.health()
  };
}
