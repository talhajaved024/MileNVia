/**
 * One-shot, in-memory hand-off of freshly issued MFA recovery codes to the public recovery page.
 * Confirming enrollment revokes the session, so the codes cannot be shown inside the authenticated
 * shell. They are never written to storage and are dropped once read.
 */
let pending: string[] | null = null;

export function stashRecoveryCodes(codes: string[]) {
  pending = [...codes];
}

export function takeRecoveryCodes(): string[] | null {
  const codes = pending;
  pending = null;
  return codes;
}
