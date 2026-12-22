import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Bell, ChevronDown, LogOut, Menu, X } from 'lucide-react';
import { MealBridgeLogo } from './MealBridgeLogo';

export interface OpsNavItem {
  key: string;
  label: string;
  to?: string;
  active: boolean;
  badge?: string | number;
  icon?: ReactNode;
  onClick?: () => void;
}

export interface OpsSecondaryItem {
  key: string;
  label: string;
  to?: string;
  icon?: ReactNode;
  onClick?: () => void;
}

interface OpsHeaderProps {
  subtitle: string;
  primaryNav: OpsNavItem[];
  secondaryNav?: OpsSecondaryItem[];
  identityLabel: string;
  identityVerified?: boolean;
  unreadCount?: number;
  notificationsTo?: string;
  onNotificationsClick?: () => void;
  primaryAction?: ReactNode;
  onSignOut: () => void;
  signOutLabel?: string;
  brandTo?: string;
}

export function OpsHeader({
  subtitle,
  primaryNav,
  secondaryNav = [],
  identityLabel,
  identityVerified = true,
  unreadCount = 0,
  notificationsTo,
  onNotificationsClick,
  primaryAction,
  onSignOut,
  signOutLabel = 'Sign out',
  brandTo,
}: OpsHeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const brandContent = (
    <MealBridgeLogo
      variant="horizontal"
      surface="dark"
      size={34}
      subtitle={subtitle}
      ariaLabel={`MealBridge — ${subtitle}`}
    />
  );

  return (
    <header className="bg-night-surface border-b border-night-border px-4 sm:px-8 sticky top-0 z-30">
      <div className="max-w-7xl mx-auto h-16 flex items-center justify-between gap-4">
        {/* Left: Brand + Primary Horizontal Nav */}
        <div className="flex items-center gap-6 min-w-0">
          {brandTo ? (
            <Link to={brandTo} className="shrink-0 focus-visible:outline-none">
              {brandContent}
            </Link>
          ) : (
            brandContent
          )}

          <nav aria-label="Primary" className="hidden md:flex items-center gap-1 overflow-x-auto">
            {primaryNav.map((item) => {
              const cls = `inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium whitespace-nowrap transition-colors ${
                item.active
                  ? 'bg-emerald-pill-bg text-emerald-pill-text'
                  : 'text-night-muted hover:text-night-text hover:bg-night-surface-high'
              }`;

              const inner = (
                <>
                  <span>{item.label}</span>
                  {item.badge !== undefined && Number(item.badge) > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-night-surface-high text-night-text text-[11px] tabular-nums">
                      {item.badge}
                    </span>
                  )}
                </>
              );

              if (item.to) {
                return (
                  <Link key={item.key} to={item.to} className={cls}>
                    {inner}
                  </Link>
                );
              }
              return (
                <button key={item.key} type="button" onClick={item.onClick} className={cls}>
                  {inner}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Right: Identity Pill + Notifications + Primary Action + Workspace Menu */}
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-full bg-night-surface-high border border-night-border max-w-[220px]">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                identityVerified ? 'bg-emerald-bright' : 'bg-amber-accent'
              }`}
            />
            <span className="text-xs font-medium text-night-text tabular-nums truncate">
              {identityLabel}
            </span>
          </div>

          {notificationsTo ? (
            <Link
              to={notificationsTo}
              aria-label="Notifications"
              className="relative inline-flex items-center justify-center w-9 h-9 rounded-md bg-night-surface-high border border-night-border text-night-muted hover:text-night-text transition-colors"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-amber-accent" />
              )}
            </Link>
          ) : onNotificationsClick ? (
            <button
              type="button"
              onClick={onNotificationsClick}
              aria-label="Notifications"
              className="relative inline-flex items-center justify-center w-9 h-9 rounded-md bg-night-surface-high border border-night-border text-night-muted hover:text-night-text transition-colors"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-amber-accent" />
              )}
            </button>
          ) : null}

          {primaryAction}

          {/* Secondary Menu (More / Account) */}
          {secondaryNav.length > 0 ? (
            <div className="relative hidden md:block">
              <button
                type="button"
                onClick={() => setMenuOpen((o) => !o)}
                aria-expanded={menuOpen}
                className="inline-flex items-center gap-1 h-9 px-2.5 rounded-md bg-night-surface-high border border-night-border text-night-muted hover:text-night-text text-xs font-medium transition-colors"
              >
                <span>Menu</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </button>

              {menuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    onClick={() => setMenuOpen(false)}
                  />
                  <div className="absolute right-0 mt-2 w-56 rounded-xl bg-night-surface border border-night-border shadow-2xl py-1.5 z-40">
                    {secondaryNav.map((item) =>
                      item.to ? (
                        <Link
                          key={item.key}
                          to={item.to}
                          onClick={() => setMenuOpen(false)}
                          className="flex items-center gap-2.5 px-3.5 py-2 text-sm text-night-muted hover:text-night-text hover:bg-night-surface-high transition-colors"
                        >
                          {item.icon}
                          <span>{item.label}</span>
                        </Link>
                      ) : (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => {
                            setMenuOpen(false);
                            item.onClick?.();
                          }}
                          className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-night-muted hover:text-night-text hover:bg-night-surface-high transition-colors text-left"
                        >
                          {item.icon}
                          <span>{item.label}</span>
                        </button>
                      ),
                    )}
                    <div className="my-1 border-t border-night-border" />
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onSignOut();
                      }}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-red-300 hover:bg-night-surface-high transition-colors text-left"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>{signOutLabel}</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={onSignOut}
              className="hidden md:inline-flex items-center gap-1.5 h-9 px-3 rounded-md bg-night-surface-high border border-night-border text-night-muted hover:text-night-text text-xs font-medium transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{signOutLabel}</span>
            </button>
          )}

          {/* Mobile Drawer Trigger */}
          <button
            type="button"
            onClick={() => setMobileOpen((o) => !o)}
            aria-label="Toggle navigation"
            className="md:hidden inline-flex items-center justify-center w-9 h-9 rounded-md bg-night-surface-high border border-night-border text-night-muted hover:text-night-text"
          >
            {mobileOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileOpen && (
        <div className="md:hidden border-t border-night-border py-3 space-y-2">
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-night-surface-high border border-night-border">
            <span
              className={`w-2 h-2 rounded-full ${
                identityVerified ? 'bg-emerald-bright' : 'bg-amber-accent'
              }`}
            />
            <span className="text-xs font-medium text-night-text truncate">{identityLabel}</span>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {primaryNav.map((item) => {
              const cls = `flex items-center gap-2 px-3 py-2 rounded-md text-xs font-medium ${
                item.active
                  ? 'bg-emerald-pill-bg text-emerald-pill-text'
                  : 'text-night-muted bg-night-surface-high/50 hover:text-night-text'
              }`;
              return item.to ? (
                <Link
                  key={item.key}
                  to={item.to}
                  onClick={() => setMobileOpen(false)}
                  className={cls}
                >
                  {item.icon}
                  <span className="truncate">{item.label}</span>
                </Link>
              ) : (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    setMobileOpen(false);
                    item.onClick?.();
                  }}
                  className={cls}
                >
                  {item.icon}
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}

            {secondaryNav.map((item) =>
              item.to ? (
                <Link
                  key={item.key}
                  to={item.to}
                  onClick={() => setMobileOpen(false)}
                  className="flex items-center gap-2 px-3 py-2 rounded-md text-xs font-medium text-night-muted hover:text-night-text bg-night-surface-high/30"
                >
                  {item.icon}
                  <span className="truncate">{item.label}</span>
                </Link>
              ) : (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    setMobileOpen(false);
                    item.onClick?.();
                  }}
                  className="flex items-center gap-2 px-3 py-2 rounded-md text-xs font-medium text-night-muted hover:text-night-text bg-night-surface-high/30 text-left"
                >
                  {item.icon}
                  <span className="truncate">{item.label}</span>
                </button>
              ),
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              onSignOut();
            }}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-md text-xs font-medium text-red-300 bg-night-surface-high border border-night-border"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{signOutLabel}</span>
          </button>
        </div>
      )}
    </header>
  );
}
