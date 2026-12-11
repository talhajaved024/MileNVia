import { render, screen } from '@testing-library/react';
import { encode } from 'uqr';
import { describe, expect, it } from 'vitest';
import { expectNoAxeViolations } from '@/test/axe';
import { otpauthUri, QrCode } from './qr-code';

describe('two-factor QR code', () => {
  it('builds the standard key URI with the issuer, account and the server TOTP parameters', () => {
    expect(otpauthUri('JBSWY3DPEHPK3PXP', 'mile&via', 'Ada Lovelace')).toBe(
      'otpauth://totp/mile%26via%3AAda%20Lovelace?secret=JBSWY3DPEHPK3PXP&issuer=mile%26via&algorithm=SHA1&digits=6&period=30',
    );
  });

  it('draws exactly the encoded module grid, dark on white, as a labelled image (axe clean)', async () => {
    const value = otpauthUri('JBSWY3DPEHPK3PXP', 'mile&via', 'Ada');
    render(<QrCode value={value} label="QR code for your authenticator app" />);
    const svg = screen.getByRole('img', { name: 'QR code for your authenticator app' });
    const { data } = encode(value, { ecc: 'M', border: 4 });
    expect(svg.getAttribute('viewBox')).toBe(`0 0 ${data.length} ${data.length}`);
    // Rebuild the grid from the drawn squares and compare it with the encoder's.
    const drawn = data.map((row) => row.map(() => false));
    for (const [, x, y] of (svg.querySelector('path')?.getAttribute('d') ?? '').matchAll(/M(\d+) (\d+)h1v1h-1z/g)) { const row = drawn[Number(y)]; if (row) row[Number(x)] = true; }
    expect(drawn).toEqual(data);
    expect(svg.querySelector('rect')?.getAttribute('fill')).toBe('#ffffff');
    await expectNoAxeViolations(document.body);
  });
});
