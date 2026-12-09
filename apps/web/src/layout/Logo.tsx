import iconUrl from '@/assets/brand/mileandvia-icon.png';
import logoDarkUrl from '@/assets/brand/mileandvia-logo-dark.png';
import logoUrl from '@/assets/brand/mileandvia-logo.png';
import { cn } from '@/lib/cn';

/** Product name as displayed and announced: titles, labels, alt text and the authenticator issuer. */
export const APP_NAME = 'mile&via';
/** Filename-safe form of the product name (no `&`), for downloads. */
export const APP_SLUG = 'mileandvia';
/** Brand slogan, shown as a tagline under the logo on public pages and at the foot of the expanded sidebar. */
export const APP_SLOGAN = 'Every Milestone Has a Path.';

// Intrinsic sizes of the generated assets (src/assets/brand), so the browser reserves space (no layout shift).
const WORDMARK = { width: 426, height: 96 };

/**
 * Brand mark. `withText` shows the full wordmark (mark + "mile&via."); otherwise only the mark.
 * The wordmark's lettering is dark plum, so dark theme swaps in a variant with light lettering.
 * `tone="light"` always uses the light lettering, for placement on a dark image in either theme.
 */
export function Logo({ withText = true, size = 'sm', tone = 'auto' }: { withText?: boolean; size?: 'sm' | 'lg'; tone?: 'auto' | 'light' }) {
  if (!withText) {
    return <img src={iconUrl} alt="" width={96} height={96} className={cn('shrink-0', size === 'lg' ? 'size-[40px]' : 'size-[28px]')} />;
  }
  const height = size === 'lg' ? 'h-[40px]' : 'h-[26px]';
  if (tone === 'light') return <img src={logoDarkUrl} alt={APP_NAME} {...WORDMARK} className={cn(height, 'w-auto')} />;
  return (
    <span className="flex items-center">
      <img src={logoUrl} alt={APP_NAME} {...WORDMARK} className={cn(height, 'w-auto dark:hidden')} />
      <img src={logoDarkUrl} alt={APP_NAME} {...WORDMARK} className={cn(height, 'hidden w-auto dark:block')} />
    </span>
  );
}
