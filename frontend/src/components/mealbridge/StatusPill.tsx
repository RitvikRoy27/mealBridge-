import type { ReactNode } from 'react';
import type { PillTone } from './statusTone';

const toneClasses: Record<PillTone, string> = {
  emerald: 'bg-emerald-pill-bg text-emerald-pill-text',
  amber: 'bg-amber-pill-bg text-amber-pill-text',
  danger: 'bg-red-950/70 text-red-300 border border-red-800/60',
  neutral: 'bg-night-surface-high text-night-muted border border-night-border',
};

export function StatusPill({
  children,
  tone = 'emerald',
  icon,
  className = '',
}: {
  children: ReactNode;
  tone?: PillTone;
  icon?: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium shrink-0 ${toneClasses[tone]} ${className}`}
    >
      {icon}
      <span>{children}</span>
    </span>
  );
}
