import { Router } from 'express';
import { ZeroAddress } from 'ethers';
import { ApiError } from '../errors.js';
import { address, certificateId } from '../utils/validate.js';

export default function writeRoutes(auth, web3, config, emailAccounts) {
  const router = Router();
  const role = (req, name) => { if (!req.identity.roles.includes(name)) throw new ApiError(403, 'FORBIDDEN', 'Insufficient permissions.'); };
  const text = (value, label) => { if (typeof value !== 'string' || !value.trim() || Buffer.byteLength(value, 'utf8') > 256) throw new ApiError(400, 'INVALID_INPUT', label + ' must be 1 to 256 UTF-8 bytes.'); return value.trim(); };
  const tx = (req, method, args) => ({ from: req.identity.address, to: config.contractAddress, chainId: config.chainId, data: web3.encodeTransaction(method, args), value: '0' });
  router.post('/institution/register', auth.requireSession, (req, res) => {
    if (req.identity.roles.includes('INSTITUTION')) throw new ApiError(409, 'ALREADY_REGISTERED', 'Institution already registered.');
    res.json({ transaction: tx(req, 'registerInstitution', [text(req.body?.name, 'name')]) });
  });
  router.post('/institution/:address/verify', auth.requireSession, async (req, res) => {
    role(req, 'ADMIN'); const target = address(req.params.address), inst = await web3.institution(target);
    if (inst.dateRegistered === 0n) throw new ApiError(404, 'INSTITUTION_NOT_FOUND', 'Institution not found.');
    if (inst.isVerified) throw new ApiError(409, 'ALREADY_VERIFIED', 'Institution already verified.');
    res.json({ transaction: tx(req, 'verifyInstitution', [target]) });
  });
  router.post('/institution/:address/revoke-verification', auth.requireSession, async (req, res) => {
    role(req, 'ADMIN'); const target = address(req.params.address), inst = await web3.institution(target);
    if (inst.dateRegistered === 0n) throw new ApiError(404, 'INSTITUTION_NOT_FOUND', 'Institution not found.');
    if (!inst.isVerified) throw new ApiError(409, 'NOT_VERIFIED', 'Institution is not verified.');
    res.json({ transaction: tx(req, 'revokeInstitutionVerification', [target]) });
  });
  router.post('/certificate/issue', auth.requireSession, (req, res) => {
    role(req, 'VERIFIED_INSTITUTION'); const student = address(req.body?.studentAddress);
    if (student === ZeroAddress) throw new ApiError(400, 'INVALID_ADDRESS', 'Student address cannot be zero.');
    const days = req.body?.expiryDays;
    if (!Number.isInteger(days) || days < 0 || days > 36500) throw new ApiError(400, 'INVALID_INPUT', 'expiryDays must be an integer between 0 and 36500.');
    res.json({ transaction: tx(req, 'issueCertificate', [student, text(req.body?.studentName, 'studentName'), text(req.body?.courseTitle, 'courseTitle'), days]) });
  });
  router.post('/certificate/issue-by-user-id', auth.requireSession, (req, res) => {
    role(req, 'VERIFIED_INSTITUTION');
    const userId = text(req.body?.userId, 'userId').toUpperCase();
    if (!/^SV-[0-9A-F]{20}$/.test(userId)) throw new ApiError(400, 'INVALID_USER_ID', 'A valid SertyV user ID is required.');
    const days = req.body?.expiryDays;
    if (!Number.isInteger(days) || days < 0 || days > 36500) throw new ApiError(400, 'INVALID_INPUT', 'expiryDays must be an integer between 0 and 36500.');
    const studentName = text(req.body?.studentName, 'studentName');
    const courseTitle = text(req.body?.courseTitle, 'courseTitle');
    const prepared = emailAccounts.prepareCertificate({ userId, studentName, courseTitle, expiryDays: days, issuerAddress: req.identity.address });
    res.json({
      transaction: tx(req, 'issueCertificateToUserId', [prepared.userIdCommitment, prepared.certificateHash, days]),
      draftId: prepared.draftId,
      userId: prepared.userId,
    });
  });
  router.post('/certificate/issue-by-user-id/confirm', auth.requireSession, async (req, res) => {
    role(req, 'VERIFIED_INSTITUTION');
    res.json(await emailAccounts.confirmCertificate({
      draftId: req.body?.draftId,
      transactionHash: req.body?.transactionHash,
      issuerAddress: req.identity.address,
    }));
  });
  router.post('/certificate/:id/revoke', auth.requireSession, async (req, res) => {
    const id = certificateId(req.params.id), [cert] = await web3.certificate(id);
    if (!req.identity.roles.includes('ADMIN') && cert.issuerAddress !== req.identity.address) throw new ApiError(403, 'FORBIDDEN', 'Only the original issuer or admin can revoke this certificate.');
    if (!cert.isValid) throw new ApiError(409, 'ALREADY_REVOKED', 'Certificate already revoked.');
    res.json({ transaction: tx(req, 'revokeCertificate', [id]) });
  });
  return router;
}
