/**
 * QR code payload builder and validator.
 * Rule: QR codes NEVER contain personal data (names, documents, phones, emails).
 * They only encode the opaque relative or absolute lookup path /q/<CODE>
 * and opening the record ALWAYS requires authentication.
 */

const SAFE_CODE_REGEX = /^[A-Z0-9][A-Z0-9._-]{1,63}$/;

export function normalizeTraceCode(raw: string): string {
  const trimmed = raw.trim();
  // Support full QR URLs like http://.../q/LT-L-DEMO-001 or /q/MP-M-DEMO-001
  const qMatch = /\/q\/([^/?#]+)/i.exec(trimmed);
  const candidate = qMatch ? decodeURIComponent(qMatch[1]) : trimmed;
  return candidate.trim().toUpperCase();
}

export function isValidTraceCode(code: string): boolean {
  return SAFE_CODE_REGEX.test(code.trim().toUpperCase());
}

export function buildQrLookupPath(qrCode: string): string {
  const clean = normalizeTraceCode(qrCode);
  if (!isValidTraceCode(clean)) {
    throw new Error("Código QR inválido: solo se permiten letras, números y guiones.");
  }
  return `/q/${encodeURIComponent(clean)}`;
}

export function buildQrPayloadUrl(baseUrl: string, qrCode: string): string {
  const trimmedBase = baseUrl.replace(/\/+$/, "");
  return `${trimmedBase}${buildQrLookupPath(qrCode)}`;
}
