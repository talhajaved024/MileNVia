/**
 * Decorative brand scene for the auth pages, drawn from the mile&via mark (no raster image):
 * deep plum (the wordmark's ink), soft light fields in the mark's gradient (amber → magenta → violet),
 * a light beam onto the logo, layered ridges with the mark's ribbon and a summit flag, and fine grain
 * that dithers the large gradients (no banding). Purely decorative: hidden from assistive technology.
 * Styles live in glass.css (`.auth-backdrop*`); motion stops under prefers-reduced-motion.
 */
export function AuthBackdrop() {
  return (
    <div className="auth-backdrop" aria-hidden="true">
      <div className="auth-backdrop__glow auth-backdrop__glow--amber" />
      <div className="auth-backdrop__glow auth-backdrop__glow--magenta" />
      <div className="auth-backdrop__glow auth-backdrop__glow--violet" />
      <div className="auth-backdrop__halo" />
      <div className="auth-backdrop__beam" />
      <svg className="auth-backdrop__ridges" viewBox="0 0 1440 360" preserveAspectRatio="xMidYMax slice" focusable="false">
        <defs>
          <linearGradient id="ab-ribbon" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#ffb21c" />
            <stop offset="0.3" stopColor="#ff5a1f" />
            <stop offset="0.62" stopColor="#e0218a" />
            <stop offset="1" stopColor="#8e1bb3" />
          </linearGradient>
          <linearGradient id="ab-ridge-back" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#6b1b78" stopOpacity="0.55" />
            <stop offset="1" stopColor="#14051f" stopOpacity="0.2" />
          </linearGradient>
          <linearGradient id="ab-ridge-front" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#9d1a6b" stopOpacity="0.55" />
            <stop offset="1" stopColor="#2a0a3a" stopOpacity="0.9" />
          </linearGradient>
          <linearGradient id="ab-flag" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#ff3d1f" />
            <stop offset="1" stopColor="#ff8a1f" />
          </linearGradient>
        </defs>
        {/* Back ridge: two summits, like the mark's "M". */}
        <path
          d="M0 360V292C120 284 236 168 330 140C410 116 462 196 566 236C682 280 790 176 900 116C986 70 1050 58 1112 96C1196 148 1300 246 1440 236V360Z"
          fill="url(#ab-ridge-back)"
        />
        {/* Summit flag on the higher peak. */}
        <g className="auth-backdrop__flag">
          <path d="M1040 70V22" stroke="#ffd2b8" strokeOpacity="0.75" strokeWidth="2.5" strokeLinecap="round" />
          <path d="M1041 22L1078 32L1041 44Z" fill="url(#ab-flag)" />
        </g>
        {/* Front ridge. */}
        <path d="M0 360V318C180 262 318 316 472 292C640 266 742 214 892 246C1060 282 1210 330 1440 268V360Z" fill="url(#ab-ridge-front)" />
        {/* The ribbon: the mark's gradient band with a soft highlight. */}
        <path
          d="M-30 336C180 262 312 334 484 300C664 264 760 188 906 228C1070 272 1206 340 1470 252"
          fill="none"
          stroke="url(#ab-ribbon)"
          strokeWidth="18"
          strokeLinecap="round"
          opacity="0.85"
        />
        <path
          d="M-30 336C180 262 312 334 484 300C664 264 760 188 906 228C1070 272 1206 340 1470 252"
          fill="none"
          stroke="#fff3ea"
          strokeOpacity="0.35"
          strokeWidth="3"
          strokeLinecap="round"
          transform="translate(0 -4)"
        />
      </svg>
      <svg className="auth-backdrop__grain" focusable="false">
        <filter id="ab-grain">
          <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" stitchTiles="stitch" />
          <feColorMatrix type="saturate" values="0" />
        </filter>
        <rect width="100%" height="100%" filter="url(#ab-grain)" />
      </svg>
    </div>
  );
}
