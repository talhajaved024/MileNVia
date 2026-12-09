import { describe, expect, it } from 'vitest';
import { MAX_PASSWORD, MIN_NEW_PASSWORD, newPasswordError, passwordLength } from './password-policy';

describe('new-password policy (contract 0.7.0)', () => {
  it('accepts 10 to 256 characters and rejects outside that range', () => {
    expect(MIN_NEW_PASSWORD).toBe(10);
    expect(newPasswordError('a'.repeat(9))).toBe('Use at least 10 characters.');
    expect(newPasswordError('a'.repeat(10))).toBeUndefined();
    expect(newPasswordError('a'.repeat(MAX_PASSWORD))).toBeUndefined();
    expect(newPasswordError('a'.repeat(MAX_PASSWORD + 1))).toBe('Use at most 256 characters.');
  });

  it('counts Unicode code points like the server, and keeps whitespace significant', () => {
    expect(passwordLength('🔐🔐🔐🔐🔐')).toBe(5); // 10 UTF-16 units, 5 characters
    expect(newPasswordError('🔐'.repeat(5))).toBe('Use at least 10 characters.');
    expect(newPasswordError('  pass  wd ')).toBeUndefined(); // 11 characters, spaces counted
  });
});
