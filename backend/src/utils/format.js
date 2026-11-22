import { getAddress } from 'ethers';
function timestamp(value) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0 || n > 8640000000000) throw new Error('Unsupported timestamp');
  return n;
}
export function institution(addr, inst) {
  const dateRegistered = timestamp(inst.dateRegistered);
  return { address: getAddress(addr), name: inst.name, isVerified: inst.isVerified, dateRegistered, dateRegisteredISO: new Date(dateRegistered * 1000).toISOString() };
}
export function certificate(c, isCurrentlyValid, issuerName) {
  const issueDate = timestamp(c.issueDate);
  const neverExpires = c.expiryDate === 0n;
  const expiryDate = neverExpires ? null : timestamp(c.expiryDate);
  return { id: c.id.toString(), studentName: c.studentName, studentAddress: getAddress(c.studentAddress), issuerAddress: getAddress(c.issuerAddress), issuerName: issuerName || null, courseTitle: c.courseTitle, issueDate, issueDateISO: new Date(issueDate * 1000).toISOString(), expiryDate, expiryDateISO: neverExpires ? null : new Date(expiryDate * 1000).toISOString(), neverExpires, isValid: c.isValid, isCurrentlyValid, status: !c.isValid ? 'REVOKED' : !isCurrentlyValid ? 'EXPIRED' : 'VALID', certificateHash: c.certificateHash };
}
