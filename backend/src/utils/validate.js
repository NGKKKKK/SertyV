import { getAddress, isAddress, MaxUint256 } from 'ethers';
import { ApiError } from '../errors.js';
export function address(value) {
  if (typeof value !== 'string' || !isAddress(value)) throw new ApiError(400, 'INVALID_ADDRESS', 'A valid Ethereum address is required.');
  return getAddress(value);
}
export function recipientIdentifier(value) {
  if (value === undefined) return null;
  if (typeof value !== 'string') throw new ApiError(400, 'INVALID_RECIPIENT', 'recipient must be a wallet address or user ID.');
  const identifier = value.trim();
  if (/^0x[0-9a-fA-F]{40}$/.test(identifier)) return { type: 'wallet', value: getAddress(identifier) };
  if (/^SV-[0-9a-fA-F]{20}$/i.test(identifier)) return { type: 'email', value: identifier.toUpperCase() };
  throw new ApiError(400, 'INVALID_RECIPIENT', 'recipient must be a wallet address or an SV- user ID.');
}
export function certificateId(value) {
  // JSON numbers must be safe integers; send large uint256 identifiers as strings.
  if (typeof value === 'number' && !Number.isSafeInteger(value)) value = null;
  if (!['string', 'number'].includes(typeof value) || !/^[0-9]{1,78}$/.test(String(value))) throw new ApiError(400, 'INVALID_CERTIFICATE_ID', 'A positive uint256 decimal identifier is required.');
  const id = BigInt(value);
  if (id < 1n || id > MaxUint256) throw new ApiError(400, 'INVALID_CERTIFICATE_ID', 'A positive uint256 decimal identifier is required.');
  return id;
}
export function hash(value) {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(value)) throw new ApiError(400, 'INVALID_HASH', 'Hash must be 0x followed by 64 hexadecimal characters.');
  return value;
}
export function pagination(query) {
  const parse = (value, fallback, min, max) => {
    if (value === undefined) return fallback;
    if (typeof value !== 'string' || !/^[0-9]{1,16}$/.test(value)) throw new ApiError(400, 'INVALID_PAGINATION', 'offset and limit must be integers in the permitted range.');
    const n = Number(value);
    if (!Number.isSafeInteger(n) || n < min || n > max) throw new ApiError(400, 'INVALID_PAGINATION', 'offset must be non-negative; limit must be between 1 and 100.');
    return n;
  };
  return { offset: parse(query.offset, 0, 0, Number.MAX_SAFE_INTEGER), limit: parse(query.limit, 50, 1, 100) };
}
