/**
 * New-password rule shared by invite/reset redemption and self-service change (contract 0.7.0:
 * `POST /auth/redeem` and `POST /auth/password` accept 10–256 characters). The server's JSON-schema
 * lengths count Unicode code points, not UTF-16 units, so an emoji counts as one character.
 * Whitespace is significant: values are never trimmed.
 */
export const MIN_NEW_PASSWORD = 10;
export const MAX_PASSWORD = 256;

export const passwordLength = (value: string) => [...value].length;

/** Returns the validation message for a proposed new password, or undefined when it is acceptable. */
export function newPasswordError(value: string): string | undefined {
  const n = passwordLength(value);
  if (n < MIN_NEW_PASSWORD) return `Use at least ${MIN_NEW_PASSWORD} characters.`;
  if (n > MAX_PASSWORD) return `Use at most ${MAX_PASSWORD} characters.`;
  return undefined;
}

export const NEW_PASSWORD_HINT = `At least ${MIN_NEW_PASSWORD} characters. A few unrelated words make a strong, memorable password.`;
