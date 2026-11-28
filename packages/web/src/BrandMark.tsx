import { Link } from 'react-router-dom';

export function BrandMark({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={`brand-mark ${className}`.trim()}>
      <path
        d="M6 9c7 0 7 14 14 14M26 9c-7 0-7 14-14 14M10 6c0 7 12 7 12 14M22 26c0-7-12-7-12-14"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <circle cx="6" cy="9" r="1.6" fill="currentColor" />
      <circle cx="26" cy="9" r="1.6" fill="currentColor" />
      <circle cx="6" cy="23" r="1.6" fill="currentColor" />
      <circle cx="26" cy="23" r="1.6" fill="currentColor" />
    </svg>
  );
}

export function BrandLockup({
  to = '/',
  product = 'Skein',
  tagline = 'Fleet control plane',
  className = '',
  onClick,
}: {
  to?: string;
  product?: string;
  tagline?: string;
  className?: string;
  onClick?: () => void;
}) {
  return (
    <Link to={to} className={`brand-lockup ${className}`.trim()} onClick={onClick} aria-label={`${product} home`}>
      <BrandMark />
      <span className="brand-lockup-word">
        <strong>{product}</strong>
        <small>{tagline}</small>
      </span>
    </Link>
  );
}
