interface EduHubLogoProps {
  showTagline?: boolean;
  size?: 'sm' | 'md' | 'lg';
  darkSurface?: boolean;
}

export function EduHubLogo({
  showTagline = false,
  size = 'md',
  darkSurface = false,
}: EduHubLogoProps) {
  const iconSize = size === 'sm' ? 28 : size === 'lg' ? 40 : 34;
  const textClass =
    size === 'sm' ? 'text-lg' : size === 'lg' ? 'text-2xl' : 'text-xl';

  return (
    <div className="inline-flex items-center gap-2.5 select-none shrink-0">
      <svg
        width={iconSize}
        height={iconSize}
        viewBox="0 0 64 64"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect width="64" height="64" rx="14" fill="#0F4C81" />
        <path d="M32 14L12 24L32 34L52 24L32 14Z" fill="#FFFFFF" />
        <path
          d="M20 30V42C20 45.5 25.4 49 32 49C38.6 49 44 45.5 44 42V30L32 36L20 30Z"
          fill="#DCE8F5"
        />
        <path
          d="M50 25V41"
          stroke="#F59E0B"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <circle cx="50" cy="43" r="3" fill="#F59E0B" />
      </svg>
      <div className="flex flex-col leading-none">
        <span
          className={`font-display font-bold tracking-tight whitespace-nowrap ${textClass} ${
            darkSurface ? 'text-white' : 'text-slate-900'
          }`}
        >
          EduHub
        </span>
        {showTagline && (
          <span
            className={`mt-1 text-xs whitespace-nowrap ${
              darkSurface ? 'text-slate-300' : 'text-slate-500'
            }`}
          >
            Your App. Your learning. In OneHUB
          </span>
        )}
      </div>
    </div>
  );
}
