import type { ReactNode } from 'react';

export type KpiAccent = 'default' | 'emerald' | 'amber';

export interface KpiItem {
  label: string;
  value: string | number;
  valueAccent?: KpiAccent;
  icon?: ReactNode;
  iconBg?: 'emerald-pill' | 'surface-high' | 'amber-pill';
  pill?: string;
  pillTone?: 'emerald' | 'amber' | 'neutral';
}

const valueColor: Record<KpiAccent, string> = {
  default: 'text-night-text',
  emerald: 'text-emerald-bright',
  amber: 'text-amber-pill-text',
};

const iconBgClass = {
  'emerald-pill': 'bg-emerald-pill-bg text-emerald-pill-text',
  'surface-high': 'bg-night-surface-high text-emerald-bright',
  'amber-pill': 'bg-amber-pill-bg text-amber-pill-text',
};

const pillClass = {
  emerald: 'bg-emerald-pill-bg text-emerald-pill-text',
  amber: 'bg-amber-pill-bg text-amber-pill-text',
  neutral: 'bg-night-surface-high text-night-muted border border-night-border',
};

export function KpiStrip({ items }: { items: KpiItem[] }) {
  return (
    <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {items.map((item) => (
        <div
          key={item.label}
          className="bg-night-surface border border-night-border rounded-xl p-4 flex items-center justify-between gap-3"
        >
          <div className="min-w-0">
            <p className="text-xs font-medium text-night-muted truncate">{item.label}</p>
            <p
              className={`font-headline font-semibold text-lg mt-0.5 tabular-nums truncate ${
                valueColor[item.valueAccent || 'default']
              }`}
            >
              {item.value}
            </p>
          </div>
          {item.pill ? (
            <span
              className={`px-2.5 py-1 rounded-full text-xs font-medium tabular-nums shrink-0 ${
                pillClass[item.pillTone || 'emerald']
              }`}
            >
              {item.pill}
            </span>
          ) : item.icon ? (
            <div
              className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                iconBgClass[item.iconBg || 'emerald-pill']
              }`}
            >
              {item.icon}
            </div>
          ) : null}
        </div>
      ))}
    </section>
  );
}
