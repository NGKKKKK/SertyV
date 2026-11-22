export class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
export const rpcUnavailable = () => new ApiError(503, 'RPC_UNAVAILABLE', 'Blockchain RPC is unavailable. Try again later.');
export const missingCertificate = () => new ApiError(404, 'CERTIFICATE_NOT_FOUND', 'Certificate not found.');
