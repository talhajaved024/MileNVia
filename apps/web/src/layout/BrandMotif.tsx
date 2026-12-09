/**
 * Small brand signature at the foot of the expanded sidebar: the sign-in scene's ridge, ribbon and
 * summit flag, drawn faintly. Decorative only.
 */
export function BrandMotif() {
  return (
    <div className="pointer-events-none px-3 pb-2 opacity-70 dark:opacity-80" aria-hidden="true">
      <svg viewBox="0 0 248 72" className="block h-auto w-full" focusable="false">
        <defs>
          <linearGradient id="bm-ribbon" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#ff9f2e" />
            <stop offset="0.3" stopColor="#ff5a3c" />
            <stop offset="0.62" stopColor="#e0218a" />
            <stop offset="1" stopColor="#8e1bb3" />
          </linearGradient>
        </defs>
        <path d="M0 72V54C28 50 50 30 70 28C88 26 98 40 116 46C136 52 152 32 172 22C184 16 196 16 206 24C220 34 234 46 248 44V72Z" fill="var(--accent-soft)" />
        <path d="M190 20V6" stroke="var(--muted)" strokeOpacity="0.6" strokeWidth="1.25" strokeLinecap="round" />
        <path d="M190.6 6L201 9L190.6 12.5Z" fill="#ff5a3c" />
        <path d="M-4 66C34 54 60 66 94 60C128 54 148 42 176 48C206 54 224 66 252 54" fill="none" stroke="url(#bm-ribbon)" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
    </div>
  );
}
