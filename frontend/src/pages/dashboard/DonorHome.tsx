import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { getDonations, getMyDonations, cancelDonation, type Donation } from '../../services/api';
import { socketService } from '../../services/socket';
import {
  PlusCircle,
  Map,
  Clock,
  TrendingUp,
  AlertTriangle,
  X,
  Image as ImageIcon,
  Shield,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Package,
  Truck,
  BadgeCheck,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { KpiStrip, type KpiItem } from '../../components/mealbridge/KpiStrip';
import { StatusPill } from '../../components/mealbridge/StatusPill';
import { getDonationStatusTone } from '../../components/mealbridge/statusTone';
import { LoadingState, EmptyState, ErrorState } from '../../components/mealbridge/WorkspaceState';
import { PickupLocationDisplay } from '../../components/mealbridge/PickupLocationDisplay';

type DonorFilter = 'ALL' | 'AVAILABLE' | 'IN_TRANSIT' | 'DELIVERED';

export default function DonorHome() {
  const { t } = useTranslation();
  const [donations, setDonations] = useState<Donation[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<DonorFilter>('ALL');
  const [selectedDonation, setSelectedDonation] = useState<Donation | null>(null);
  const [currentImageIndex, setCurrentImageIndex] = useState(0);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);

  const user = JSON.parse(localStorage.getItem('user') || '{}');

  const canCancelDonation = (d: Donation): boolean => {
    const eligibleStatus =
      d.status === 'AVAILABLE' ||
      d.status === 'PARTIALLY_CLAIMED' ||
      d.status === 'FULLY_CLAIMED' ||
      d.status === 'CLAIMED';
    if (!eligibleStatus) return false;
    const hasPickedOrDelivered =
      Array.isArray(d.claims) &&
      d.claims.some((c) => c.status === 'PICKED_UP' || c.status === 'DELIVERED');
    return !hasPickedOrDelivered;
  };

  const handleCancelListing = async (id: string) => {
    setCancellingId(id);
    try {
      await cancelDonation(id);
      toast.success('Donation listing cancelled', {
        description: 'Open unpicked claims have been closed and participants notified.',
      });
      setConfirmCancelId(null);
      if (selectedDonation?.id === id) {
        setSelectedDonation(null);
      }
      await load();
    } catch (err: unknown) {
      const errorObj = err as { response?: { data?: { message?: string } }; message?: string };
      toast.error('Cannot cancel listing', {
        description:
          errorObj?.response?.data?.message ||
          errorObj?.message ||
          'Failed to cancel donation listing.',
      });
    } finally {
      setCancellingId(null);
    }
  };

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      let data: Donation[] | null = null;
      try {
        if (typeof getMyDonations === 'function') {
          const res = await getMyDonations({ limit: 100 });
          data = res?.data || [];
        }
      } catch {
        data = null;
      }
      if (!data) {
        data = await getDonations({
          role: 'donor',
          userId: user.id,
        });
      }
      setDonations(data);
    } catch (err: unknown) {
      const msg = (err as { message?: string })?.message || 'Failed to load donations.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void Promise.resolve().then(() => load());

    const unsubscribeCreated = socketService.onDonationCreated(() => {
      void load();
    });

    const unsubscribeClaimed = socketService.onDonationClaimed(() => {
      void load();
    });

    const unsubscribeCancelled = socketService.onDonationCancelled?.(() => {
      void load();
    });

    return () => {
      unsubscribeCreated();
      unsubscribeClaimed();
      unsubscribeCancelled?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeCount = donations.filter(
    (d) => d.status === 'AVAILABLE' || d.status === 'PARTIALLY_CLAIMED',
  ).length;
  const inTransitList = donations.filter(
    (d) =>
      d.status === 'CLAIMED' ||
      d.status === 'PICKED_UP' ||
      d.status === 'PARTIALLY_CLAIMED' ||
      d.status === 'FULLY_CLAIMED' ||
      d.status === 'PARTIALLY_DELIVERED',
  );
  const deliveredList = donations.filter((d) => d.status === 'DELIVERED');

  const getTimeRemaining = (expiryTime: Date) => {
    const now = new Date();
    const remaining = new Date(expiryTime).getTime() - now.getTime();
    if (remaining <= 0) return { hours: 0, minutes: 0, urgent: true, expired: true };
    const hours = Math.floor(remaining / (1000 * 60 * 60));
    const minutes = Math.floor((remaining % (1000 * 60 * 60)) / (1000 * 60));
    return { hours, minutes, urgent: hours < 3, expired: false };
  };

  const urgentDonations = donations.filter((d) => {
    if (d.status !== 'AVAILABLE' && d.status !== 'PARTIALLY_CLAIMED') return false;
    const time = getTimeRemaining(d.expiryTime);
    return time.urgent && !time.expired;
  });

  const filteredDonations = donations.filter((d) => {
    if (filter === 'AVAILABLE') {
      return d.status === 'AVAILABLE' || d.status === 'PARTIALLY_CLAIMED';
    }
    if (filter === 'IN_TRANSIT') {
      return (
        d.status === 'CLAIMED' ||
        d.status === 'PICKED_UP' ||
        d.status === 'PARTIALLY_CLAIMED' ||
        d.status === 'FULLY_CLAIMED' ||
        d.status === 'PARTIALLY_DELIVERED'
      );
    }
    if (filter === 'DELIVERED') return d.status === 'DELIVERED';
    return true;
  });

  const kpiItems: KpiItem[] = [
    {
      label: t('donor'),
      value: user.organizationName || user.name || 'Partner Kitchen',
      icon: <BadgeCheck className="w-5 h-5" />,
      iconBg: 'emerald-pill',
    },
    {
      label: t('yourListings'),
      value: `${activeCount} active`,
      valueAccent: activeCount > 0 ? 'emerald' : 'default',
      pill: urgentDonations.length > 0 ? `${urgentDonations.length} urgent` : t('active'),
      pillTone: urgentDonations.length > 0 ? 'amber' : 'emerald',
    },
    {
      label: t('pendingPickup'),
      value: `${inTransitList.length} in transit`,
      valueAccent: inTransitList.length > 0 ? 'amber' : 'default',
      icon: <Truck className="w-5 h-5" />,
      iconBg: 'amber-pill',
    },
    {
      label: t('delivered'),
      value: `${deliveredList.length} completed`,
      icon: <Package className="w-5 h-5" />,
      iconBg: 'surface-high',
    },
  ];

  const getGreeting = () => {
    const hour = new Date().getHours();
    if (hour < 12) return t('goodMorning');
    if (hour < 18) return t('goodAfternoon');
    return t('goodEvening');
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Compact 4-Column Status & KPI Strip */}
      <KpiStrip items={kpiItems} />

      {/* Blacklist Restriction Notice (Safe Donor-Facing Message) */}
      {user.isBlacklisted && (
        <div className="bg-red-950/60 border border-red-800/50 rounded-xl px-4 py-3 flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3">
            <AlertTriangle className="w-5 h-5 text-red-300 shrink-0" />
            <div>
              <p className="text-sm font-medium text-red-200">
                Donor Account Restricted
              </p>
              <p className="text-xs text-red-200/80">
                Creating new donation listings is currently disabled for your account. Existing active pickups and past donation history remain accessible.
              </p>
            </div>
          </div>
          <Link
            to="/dashboard/support"
            className="px-3 py-1.5 rounded-md border border-red-800/60 bg-night-surface text-xs font-medium text-night-text hover:bg-night-surface-high transition-colors"
          >
            Contact Support
          </Link>
        </div>
      )}

      {/* Expiring Soon Alert */}
      {urgentDonations.length > 0 && (
        <div className="bg-amber-pill-bg/70 border border-amber-accent/40 rounded-xl px-4 py-3 flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-pill-text shrink-0" />
            <div>
              <p className="text-sm font-medium text-amber-pill-text">{t('urgentExpiring')}</p>
              <p className="text-xs text-night-muted">
                You have {urgentDonations.length} donation{urgentDonations.length > 1 ? 's' : ''} expiring within 3 hours.
              </p>
            </div>
          </div>
          <Link
            to="/dashboard/alerts"
            className="px-3 py-1.5 rounded-md bg-night-surface border border-night-border text-xs font-medium text-night-text hover:bg-night-surface-high transition-colors"
          >
            Review Alerts
          </Link>
        </div>
      )}

      {/* Main 12-Column Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 7-Col: Donor Surplus Listings */}
        <section className="lg:col-span-7 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="font-headline font-semibold text-xl text-night-text">
                {getGreeting()}, {user.name?.split(' ')[0] || 'there'}
              </h1>
              <p className="text-sm text-night-muted">{t('manageDonations')}</p>
            </div>

            <div className="flex items-center gap-1 bg-night-surface border border-night-border rounded-lg p-1 flex-wrap">
              {(
                [
                  { key: 'ALL', label: `All (${donations.length})` },
                  { key: 'AVAILABLE', label: t('available') },
                  { key: 'IN_TRANSIT', label: t('inTransit') },
                  { key: 'DELIVERED', label: t('delivered') },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setFilter(tab.key)}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                    filter === tab.key
                      ? 'bg-night-surface-high text-night-text'
                      : 'text-night-muted hover:text-night-text'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <LoadingState message={t('loading')} />
          ) : error ? (
            <ErrorState message={error} onRetry={() => void load()} />
          ) : filteredDonations.length === 0 ? (
            <EmptyState
              icon={<Package className="w-8 h-8" />}
              title={t('noDonationsYet')}
              action={
                <Link
                  to="/dashboard/add"
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-emerald-cta hover:bg-emerald-cta-hover text-white text-sm font-medium transition-colors"
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>{t('addFirstDonation')}</span>
                </Link>
              }
            />
          ) : (
            filteredDonations.slice(0, 6).map((donation, idx) => {
              const timeLeft = getTimeRemaining(donation.expiryTime);
              const highlight =
                idx === 0 && donation.status === 'AVAILABLE';

              return (
                <article
                  key={donation.id}
                  className={`bg-night-surface border rounded-xl p-5 flex flex-col gap-4 ${
                    highlight
                      ? 'border-emerald-bright/50'
                      : 'border-night-border'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <StatusPill tone={getDonationStatusTone(donation.status)}>
                        {donation.status === 'AVAILABLE' ? t('available') : donation.status}
                      </StatusPill>
                      {donation.status === 'AVAILABLE' && timeLeft.urgent && !timeLeft.expired && (
                        <StatusPill tone="amber" icon={<Clock className="w-3 h-3" />}>
                          {timeLeft.hours}h {timeLeft.minutes}m left
                        </StatusPill>
                      )}
                      <span className="text-xs text-night-muted tabular-nums font-mono">
                        Donation ID: {donation.id.slice(0, 8)}
                      </span>
                    </div>
                    <div className="text-right tabular-nums">
                      <span className="text-sm font-semibold text-emerald-bright">
                        {donation.quantity} {donation.unit}
                      </span>
                      <p className="text-xs text-night-muted">
                        Claimed: {donation.claimedQuantity ?? 0} · Remaining:{' '}
                        {donation.remainingQuantity ??
                          Math.max(0, Number(donation.quantity || 0) - Number(donation.claimedQuantity || 0))}{' '}
                        {donation.unit}
                      </p>
                    </div>
                  </div>

                  <div>
                    <h2 className="font-headline font-semibold text-lg text-night-text">
                      {donation.name}
                    </h2>
                    <p className="text-sm text-night-muted mt-0.5 capitalize">
                      {donation.foodType}
                      {Array.isArray(donation.claims) && donation.claims.length > 0
                        ? ` · ${donation.claims.length} NGO claim(s)`
                        : ''}
                    </p>
                    <div className="text-xs text-night-muted mt-1.5">
                      <PickupLocationDisplay
                        address={donation.address || donation.location?.address}
                        latitude={donation.latitude}
                        longitude={donation.longitude}
                      />
                    </div>
                  </div>

                  <div className="bg-night-surface-high border border-night-border rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-sm text-night-text">
                      <Clock className="w-4 h-4 text-emerald-bright shrink-0" />
                      <span>
                        {t('prepared', {
                          time: new Date(donation.preparationTime).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          }),
                        })}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      {canCancelDonation(donation) && (
                        confirmCancelId === donation.id ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={cancellingId === donation.id}
                              onClick={() => void handleCancelListing(donation.id)}
                              className="px-2.5 py-1.5 rounded-md bg-red-600 hover:bg-red-500 text-white text-xs font-medium disabled:opacity-50 transition-colors"
                            >
                              {cancellingId === donation.id ? 'Cancelling...' : 'Confirm Cancel'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmCancelId(null)}
                              className="px-2.5 py-1.5 rounded-md border border-night-border bg-night-bg text-night-muted hover:text-night-text text-xs transition-colors"
                            >
                              Keep
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmCancelId(donation.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-red-800/50 bg-red-950/40 text-red-300 hover:bg-red-950/70 text-xs font-medium transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Cancel Listing</span>
                          </button>
                        )
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setCurrentImageIndex(0);
                          setSelectedDonation(donation);
                        }}
                        className="px-3.5 py-1.5 rounded-md bg-emerald-cta hover:bg-emerald-cta-hover text-white text-xs font-medium transition-colors"
                      >
                        {t('viewDetails')}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </section>

        {/* Right 5-Col: Active Handovers & Recent History */}
        <aside className="lg:col-span-5 flex flex-col gap-4">
          <div className="bg-night-surface border border-night-border rounded-xl p-5 flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <h2 className="font-headline font-semibold text-lg text-night-text">
                Active Handovers
              </h2>
              <span className="text-xs text-night-muted tabular-nums">
                {inTransitList.length} active
              </span>
            </div>

            {inTransitList.length === 0 ? (
              <div className="bg-night-surface-high border border-night-border rounded-lg p-4 text-sm text-night-muted">
                No donations are currently claimed or in transit.
              </div>
            ) : (
              inTransitList.slice(0, 4).map((donation) => (
                <div
                  key={donation.id}
                  className="bg-night-surface-high border border-night-border rounded-lg p-4 flex flex-col gap-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-night-muted tabular-nums">
                      #{donation.id.slice(0, 8)}
                    </span>
                    <StatusPill tone={getDonationStatusTone(donation.status)}>
                      {donation.status}
                    </StatusPill>
                  </div>
                  <div>
                    <h3 className="font-semibold text-sm text-night-text">
                      {donation.name} ({donation.claimedQuantity ?? donation.quantity}/{donation.quantity} {donation.unit} claimed)
                    </h3>
                    {Array.isArray(donation.claims) && donation.claims.length > 0 ? (
                      <div className="mt-2 space-y-1.5">
                        {donation.claims.slice(0, 3).map((c) => (
                          <div
                            key={c.id}
                            className="flex items-center justify-between text-xs bg-night-bg/60 border border-night-border rounded px-2.5 py-1.5"
                          >
                            <span className="text-night-text truncate">
                              {c.ngo?.organizationName || c.ngo?.name || `NGO ${c.ngoId.slice(0, 6)}`} ·{' '}
                              {c.quantity} {donation.unit}
                            </span>
                            <StatusPill tone={getDonationStatusTone(c.status)}>
                              {c.status}
                            </StatusPill>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-night-muted mt-0.5">
                        {donation.volunteerId
                          ? `Volunteer assigned (${donation.volunteerId.slice(0, 8)})`
                          : 'Awaiting volunteer pickup'}
                      </p>
                    )}
                  </div>
                  <div className="pt-3 border-t border-night-border flex items-center justify-between">
                    <span className="text-xs text-night-muted tabular-nums">
                      Remaining:{' '}
                      {donation.remainingQuantity ??
                        Math.max(0, Number(donation.quantity || 0) - Number(donation.claimedQuantity || 0))}{' '}
                      {donation.unit}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setCurrentImageIndex(0);
                        setSelectedDonation(donation);
                      }}
                      className="px-3 py-1.5 rounded-md border border-night-border bg-night-bg text-night-text hover:bg-night-surface text-xs font-medium transition-colors"
                    >
                      {t('viewDetails')}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Recent Completed + Quick Navigation */}
          <div className="bg-night-surface border border-night-border rounded-xl p-5 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="font-headline font-semibold text-lg text-night-text">
                {t('recentDonations')}
              </h2>
              <Link
                to="/dashboard/history"
                className="text-xs font-medium text-emerald-pill-text hover:underline"
              >
                {t('viewAll')}
              </Link>
            </div>

            {deliveredList.length === 0 ? (
              <p className="text-sm text-night-muted py-2">
                Completed deliveries will appear here once fulfilled.
              </p>
            ) : (
              <div className="divide-y divide-night-border">
                {deliveredList.slice(0, 4).map((donation) => (
                  <div
                    key={donation.id}
                    className="py-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-night-text truncate">
                        {donation.name} ({donation.quantity} {donation.unit})
                      </p>
                      <p className="text-xs text-night-muted tabular-nums">
                        #{donation.id.slice(0, 8)} ·{' '}
                        {new Date(donation.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                    <StatusPill tone="emerald">{t('delivered')}</StatusPill>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-3 border-t border-night-border grid grid-cols-2 gap-2">
              <Link
                to="/dashboard/map"
                className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-night-surface-high border border-night-border text-xs font-medium text-night-text hover:border-emerald-bright/40 transition-colors"
              >
                <Map className="w-3.5 h-3.5 text-emerald-bright" />
                <span>{t('discoveryMap')}</span>
              </Link>
              <Link
                to="/dashboard/impact"
                className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-night-surface-high border border-night-border text-xs font-medium text-night-text hover:border-emerald-bright/40 transition-colors"
              >
                <TrendingUp className="w-3.5 h-3.5 text-emerald-bright" />
                <span>{t('yourImpact')}</span>
              </Link>
            </div>
          </div>
        </aside>
      </div>

      {/* Detail Modal */}
      {selectedDonation && (
        <div className="fixed inset-0 z-[2000] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="bg-night-surface border border-night-border rounded-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-2xl flex flex-col md:flex-row">
            <div className="w-full md:w-1/2 bg-night-bg h-64 md:h-auto relative group">
              {selectedDonation.imageUrls && selectedDonation.imageUrls.length > 0 ? (
                <>
                  <img
                    src={selectedDonation.imageUrls[currentImageIndex]}
                    alt={selectedDonation.name}
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute bottom-4 right-4 bg-night-bg/80 border border-night-border text-night-text text-xs px-3 py-1 rounded-full tabular-nums">
                    {currentImageIndex + 1} / {selectedDonation.imageUrls.length}
                  </div>
                  {selectedDonation.imageUrls.length > 1 && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          setCurrentImageIndex(
                            (prev) =>
                              (prev - 1 + selectedDonation.imageUrls.length) %
                              selectedDonation.imageUrls.length,
                          )
                        }
                        className="absolute left-3 top-1/2 -translate-y-1/2 bg-night-bg/80 hover:bg-night-surface text-night-text p-2 rounded-full opacity-0 group-hover:opacity-100 transition-opacity"
                      >
                        <ChevronLeft className="w-5 h-5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setCurrentImageIndex(
                            (prev) => (prev + 1) % selectedDonation.imageUrls.length,
                          )
                        }
                        className="absolute right-3 top-1/2 -translate-y-1/2 bg-night-bg/80 hover:bg-night-surface text-night-text p-2 rounded-full opacity-0 group-hover:opacity-100 transition-opacity"
                      >
                        <ChevronRight className="w-5 h-5" />
                      </button>
                    </>
                  )}
                </>
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center text-night-muted">
                  <ImageIcon className="w-10 h-10 mb-2 opacity-60" />
                  <span className="text-sm">{t('noImageUploaded')}</span>
                </div>
              )}
            </div>

            <div className="w-full md:w-1/2 p-6 flex flex-col">
              <div className="flex justify-between items-start mb-4 gap-2">
                <div>
                  <h2 className="font-headline text-xl font-semibold text-night-text mb-1">
                    {selectedDonation.name}
                  </h2>
                  <p className="text-emerald-bright text-sm font-medium tabular-nums">
                    {selectedDonation.quantity} {selectedDonation.unit} · {selectedDonation.foodType}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDonation(null);
                    setCurrentImageIndex(0);
                  }}
                  className="p-1.5 hover:bg-night-surface-high rounded-md text-night-muted hover:text-night-text transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-3 flex-1">
                <div className="p-3 bg-night-surface-high rounded-lg border border-night-border">
                  <p className="text-xs text-night-muted uppercase tracking-wider mb-1">
                    {t('donor')}
                  </p>
                  <div className="flex justify-between items-center gap-2">
                    <span className="text-night-text font-medium text-sm">
                      {selectedDonation.donorName}
                    </span>
                    <StatusPill tone="emerald" icon={<Shield className="w-3 h-3" />}>
                      Trust: {selectedDonation.donorTrustScore?.toFixed(1) || 'N/A'}
                    </StatusPill>
                  </div>
                </div>

                {selectedDonation.description && (
                  <div>
                    <p className="text-xs text-night-muted mb-1">{t('description')}</p>
                    <p className="text-sm text-night-text leading-relaxed">
                      {selectedDonation.description}
                    </p>
                  </div>
                )}

                <div>
                  <p className="text-xs text-night-muted mb-2">{t('safetyCheck')}</p>
                  <div className="flex gap-2 flex-wrap">
                    <StatusPill
                      tone={selectedDonation.hygiene?.keptCovered ? 'emerald' : 'danger'}
                      icon={
                        selectedDonation.hygiene?.keptCovered ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : (
                          <X className="w-3 h-3" />
                        )
                      }
                    >
                      {selectedDonation.hygiene?.keptCovered
                        ? t('keptCovered')
                        : t('notCovered')}
                    </StatusPill>
                    <StatusPill
                      tone={selectedDonation.hygiene?.containerClean ? 'emerald' : 'danger'}
                      icon={
                        selectedDonation.hygiene?.containerClean ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : (
                          <X className="w-3 h-3" />
                        )
                      }
                    >
                      {selectedDonation.hygiene?.containerClean
                        ? t('cleanContainer')
                        : t('dirtyContainer')}
                    </StatusPill>
                  </div>
                </div>

                {/* Allocation Summary & NGO Claims Breakdown */}
                <div className="p-3 bg-night-surface-high rounded-lg border border-night-border space-y-2">
                  <p className="text-xs text-night-muted uppercase tracking-wider">
                    Allocation Progress
                  </p>
                  <div className="grid grid-cols-3 gap-2 text-xs tabular-nums">
                    <div>
                      <span className="text-night-muted block">Donated</span>
                      <span className="text-night-text font-semibold">
                        {selectedDonation.quantity} {selectedDonation.unit}
                      </span>
                    </div>
                    <div>
                      <span className="text-night-muted block">Claimed</span>
                      <span className="text-amber-pill-text font-semibold">
                        {selectedDonation.claimedQuantity ?? 0} {selectedDonation.unit}
                      </span>
                    </div>
                    <div>
                      <span className="text-night-muted block">Remaining</span>
                      <span className="text-emerald-bright font-semibold">
                        {selectedDonation.remainingQuantity ??
                          Math.max(
                            0,
                            Number(selectedDonation.quantity || 0) -
                              Number(selectedDonation.claimedQuantity || 0),
                          )}{' '}
                        {selectedDonation.unit}
                      </span>
                    </div>
                  </div>
                  {Array.isArray(selectedDonation.claims) &&
                    selectedDonation.claims.length > 0 && (
                      <div className="pt-2 border-t border-night-border space-y-1.5 max-h-36 overflow-y-auto">
                        {selectedDonation.claims.map((c) => (
                          <div
                            key={c.id}
                            className="flex items-center justify-between gap-2 text-xs bg-night-bg border border-night-border rounded px-2.5 py-1.5"
                          >
                            <div className="min-w-0">
                              <p className="text-night-text font-medium truncate">
                                {c.ngo?.organizationName || c.ngo?.name || `NGO ${c.ngoId.slice(0, 6)}`} ·{' '}
                                {c.quantity} {selectedDonation.unit}
                              </p>
                              <p className="text-[11px] text-night-muted truncate font-mono">
                                Claim #{c.id.slice(0, 8)} ·{' '}
                                {c.volunteer?.name
                                  ? `Volunteer: ${c.volunteer.name}`
                                  : 'Awaiting volunteer'}
                              </p>
                            </div>
                            <StatusPill tone={getDonationStatusTone(c.status)}>
                              {c.status}
                            </StatusPill>
                          </div>
                        ))}
                      </div>
                    )}
                </div>

                <div className="flex items-center gap-2 text-sm text-night-muted">
                  <Clock className="w-4 h-4 text-emerald-bright" />
                  <span>
                    {t('prepared', {
                      time: new Date(selectedDonation.preparationTime).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      }),
                    })}
                  </span>
                </div>
              </div>

              <div className="mt-6 pt-4 border-t border-night-border flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-night-muted tabular-nums font-mono">
                  Donation ID: {selectedDonation.id.slice(0, 8)}
                </span>
                <div className="flex items-center gap-2">
                  {canCancelDonation(selectedDonation) && (
                    <button
                      type="button"
                      disabled={cancellingId === selectedDonation.id}
                      onClick={() => void handleCancelListing(selectedDonation.id)}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-md border border-red-800/50 bg-red-950/40 text-red-300 hover:bg-red-950/70 text-xs font-medium disabled:opacity-50 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>
                        {cancellingId === selectedDonation.id ? 'Cancelling...' : 'Cancel Listing'}
                      </span>
                    </button>
                  )}
                  <StatusPill tone={getDonationStatusTone(selectedDonation.status)}>
                    {selectedDonation.status}
                  </StatusPill>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
