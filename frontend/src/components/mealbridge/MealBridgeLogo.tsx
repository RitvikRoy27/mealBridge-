export type MealBridgeLogoVariant = 'horizontal' | 'symbol';
export type MealBridgeLogoSurface = 'dark' | 'light' | 'auto';
export type MealBridgeLogoSize = 'xs' | 'sm' | 'md' | 'lg' | number;

interface MealBridgeLogoProps {
  variant?: MealBridgeLogoVariant;
  surface?: MealBridgeLogoSurface;
  size?: MealBridgeLogoSize;
  subtitle?: string;
  simplified?: boolean;
  className?: string;
  wordmarkClassName?: string;
  ariaLabel?: string;
}

const SIZE_MAP = {
  xs: { icon: 20, title: 'text-sm', subtitle: 'text-[11px]', gap: 'gap-2' },
  sm: { icon: 32, title: 'text-base', subtitle: 'text-xs', gap: 'gap-2.5' },
  md: { icon: 36, title: 'text-lg', subtitle: 'text-xs', gap: 'gap-2.5' },
  lg: { icon: 44, title: 'text-2xl', subtitle: 'text-sm', gap: 'gap-3' },
};

function resolveSizes(size: MealBridgeLogoSize) {
  if (typeof size === 'number') {
    if (size <= 24) return { icon: size, title: 'text-sm', subtitle: 'text-[11px]', gap: 'gap-2' };
    if (size <= 34) return { icon: size, title: 'text-base', subtitle: 'text-xs', gap: 'gap-2.5' };
    if (size <= 40) return { icon: size, title: 'text-xl', subtitle: 'text-xs', gap: 'gap-2.5' };
    return { icon: size, title: 'text-2xl', subtitle: 'text-sm', gap: 'gap-3' };
  }
  return SIZE_MAP[size];
}

export function MealBridgeLogo({
  variant = 'horizontal',
  surface = 'auto',
  size = 'md',
  subtitle,
  simplified,
  className = '',
  wordmarkClassName = '',
  ariaLabel = 'MealBridge',
}: MealBridgeLogoProps) {
  const dims = resolveSizes(size);
  const useSimplified = simplified ?? dims.icon <= 24;

  const mealColorClass =
    surface === 'dark'
      ? 'text-[#F1F5F2]'
      : surface === 'light'
        ? 'text-[#0C1510]'
        : 'text-[#0C1510] dark:text-[#F1F5F2]';

  const bridgeColorClass =
    surface === 'dark'
      ? 'text-[#4ADE80]'
      : surface === 'light'
        ? 'text-[#15803D]'
        : 'text-[#15803D] dark:text-[#4ADE80]';

  const subtitleColorClass =
    surface === 'dark'
      ? 'text-[#A7B8AE]'
      : surface === 'light'
        ? 'text-gray-500'
        : 'text-gray-500 dark:text-night-muted';

  const badgeStroke = surface === 'light' ? '#15803D' : '#4ADE80';
  const badgeStrokeOpacity = surface === 'light' ? 0.2 : 0.3;

  const symbolSvg = useSimplified ? (
    <svg
      width={dims.icon}
      height={dims.icon}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden={variant === 'horizontal' ? 'true' : undefined}
      role={variant === 'symbol' ? 'img' : undefined}
      aria-label={variant === 'symbol' ? ariaLabel : undefined}
      className={`shrink-0 ${variant === 'symbol' ? className : ''}`}
    >
      <rect width="32" height="32" rx="8" fill="#15803D" />
      <path
        d="M7 18.5C7 13.4 11 9.5 16 9.5C21 9.5 25 13.4 25 18.5"
        stroke="#F1F5F2"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <path
        d="M5.5 18.5H26.5"
        stroke="#4ADE80"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <path
        d="M10 22.5C12.4 24.7 19.6 24.7 22 22.5"
        stroke="#F1F5F2"
        strokeWidth="2.3"
        strokeLinecap="round"
      />
      <path
        d="M16 9.5C16 6.8 18 4.7 20.8 4.5C20.6 7.2 18.5 9.3 16 9.5Z"
        fill="#4ADE80"
      />
    </svg>
  ) : (
    <svg
      width={dims.icon}
      height={dims.icon}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden={variant === 'horizontal' ? 'true' : undefined}
      role={variant === 'symbol' ? 'img' : undefined}
      aria-label={variant === 'symbol' ? ariaLabel : undefined}
      className={`shrink-0 ${variant === 'symbol' ? className : ''}`}
    >
      <rect
        x="1"
        y="1"
        width="38"
        height="38"
        rx="10"
        fill="#15803D"
        stroke={badgeStroke}
        strokeOpacity={badgeStrokeOpacity}
        strokeWidth="1.25"
      />
      {/* Bridge arch / covered meal cloche */}
      <path
        d="M9.5 22.5C9.5 16.4 14.2 12 20 12C25.8 12 30.5 16.4 30.5 22.5"
        stroke="#F1F5F2"
        strokeWidth="2.75"
        strokeLinecap="round"
      />
      {/* Horizontal bridge span / serving rim */}
      <path
        d="M7.5 22.5H32.5"
        stroke="#4ADE80"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      {/* Donor & community connection nodes */}
      <circle cx="10.5" cy="22.5" r="2.1" fill="#F1F5F2" />
      <circle cx="29.5" cy="22.5" r="2.1" fill="#F1F5F2" />
      {/* Serving bowl / shared plate curve */}
      <path
        d="M12.5 26.8C15.5 29.5 24.5 29.5 27.5 26.8"
        stroke="#F1F5F2"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeOpacity="0.92"
      />
      {/* Nourishment leaf */}
      <path
        d="M20 12C20 8.8 22.3 6.2 25.5 6C25.3 9.2 22.9 11.7 20 12Z"
        fill="#4ADE80"
      />
    </svg>
  );

  if (variant === 'symbol') {
    return symbolSvg;
  }

  return (
    <div
      className={`inline-flex items-center ${dims.gap} shrink-0 ${className}`}
      aria-label={ariaLabel}
    >
      {symbolSvg}
      <div className="flex flex-col">
        <span
          className={`font-headline font-bold tracking-tight leading-tight ${dims.title} ${wordmarkClassName}`}
        >
          <span className={mealColorClass}>Meal</span>
          <span className={bridgeColorClass}>Bridge</span>
        </span>
        {subtitle && (
          <span className={`${dims.subtitle} ${subtitleColorClass} leading-tight`}>
            {subtitle}
          </span>
        )}
      </div>
    </div>
  );
}
