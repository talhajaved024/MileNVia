import { encode } from 'uqr';
import { useMemo } from 'react';

/**
 * Key URI for authenticator apps (Google Authenticator "Key Uri Format"): TOTP, SHA-1, 6 digits, 30 seconds, matching
 * the server (apps/api/mfa.ts). The label reads "issuer:account" so the app lists the entry under this product.
 */
export function otpauthUri(secret: string, issuer: string, account: string): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const query = new URLSearchParams({ secret, issuer, algorithm: 'SHA1', digits: '6', period: '30' });
  return `otpauth://totp/${label}?${query.toString()}`;
}

/**
 * QR code drawn locally as SVG: the value (which contains the two-factor secret) never leaves the browser, unlike an
 * online QR image service. Dark modules on white with a quiet zone in both themes, because scanners need the contrast.
 * No HTML from the library is injected: `uqr` only returns the module grid.
 */
export function QrCode({ value, label, size = 208 }: { value: string; label: string; size?: number }) {
  const { path, count } = useMemo(() => {
    const { data } = encode(value, { ecc: 'M', border: 4 });
    let d = '';
    data.forEach((row, y) => row.forEach((dark, x) => { if (dark) d += `M${x} ${y}h1v1h-1z`; }));
    return { path: d, count: data.length };
  }, [value]);
  return (
    <svg role="img" aria-label={label} width={size} height={size} viewBox={`0 0 ${count} ${count}`} shapeRendering="crispEdges" className="rounded-md">
      <rect width={count} height={count} fill="#ffffff" />
      <path d={path} fill="#000000" />
    </svg>
  );
}
