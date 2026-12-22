import { useEffect, useState, useRef, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  getDonations,
  claimDonation,
  getMyClaims,
  cancelClaim,
  type Donation,
  type DonationClaim,
} from '../../services/api';

async function loadMyClaimsSafe(): Promise<DonationClaim[]> {
  try {
    if (typeof getMyClaims !== 'function') return [];
    const res = await getMyClaims({ limit: 100 });
    return res?.data || [];
  } catch {
    return [];
  }
}
import { socketService } from '../../services/socket';
import {
  Clock,
  X,
  Image as ImageIcon,
  Shield,
  CheckCircle2,
  MapPin,
  ChevronLeft,
  ChevronRight,
  Navigation2,
  Radio,
  BadgeCheck,
  Truck,
  Radar,
  Star,
} from 'lucide-react';
import { toast } from 'sonner';
import { MapContainer, TileLayer, Marker, Polyline, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { KpiStrip, type KpiItem } from '../../components/mealbridge/KpiStrip';
import { StatusPill } from '../../components/mealbridge/StatusPill';
import { getDonationStatusTone } from '../../components/mealbridge/statusTone';
import { LoadingState, EmptyState, ErrorState } from '../../components/mealbridge/WorkspaceState';
import { PickupLocationDisplay } from '../../components/mealbridge/PickupLocationDisplay';

// Fix for default marker icons
// eslint-disable-next-line @typescript-eslint/no-explicit-any
delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon-2x.png',
  iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon.png',
  shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-shadow.png',
});

const volunteerIcon = new L.DivIcon({
  className: 'volunteer-live-marker',
  html: `<div style="width:16px;height:16px;background:#4ADE80;border-radius:50%;border:3px solid #0C1510;box-shadow:0 0 0 4px rgba(74,222,128,0.35);"></div>`,
  iconSize: [16, 16],
  iconAnchor: [8, 8],
});

const pickupIcon = new L.DivIcon({
  className: 'pickup-marker',
  html: `<div style="width:14px;height:14px;background:#F59E0B;border-radius:50%;border:2px solid #0C1510;"></div>`,
  iconSize: [14, 14],
  iconAnchor: [7, 7],
});

function MapFollower({ position }: { position: [number, number] }) {
  const map = useMap();
  useEffect(() => {
    map.flyTo(position, map.getZoom(), { duration: 0.5 });
  }, [position, map]);
  return null;
}

type FeedCategory = 'ALL' | 'cooked' | 'bakery' | 'produce';

export default function NGODashboard() {
  const { t } = useTranslation();
  const [donations, setDonations] = useState<Donation[]>([]);
  const [myClaims, setMyClaims] = useState<DonationClaim[]>([]);
  const [claimQuantities, setClaimQuantities] = useState<Record<string, string>>({});
  const [cancellingClaimId, setCancellingClaimId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<FeedCategory>('ALL');
  const [selectedDonation, setSelectedDonation] = useState<Donation | null>(null);
  const [claiming, setClaiming] = useState<string | null>(null);
  const [currentImageIndex, setCurrentImageIndex] = useState(0);
  const [trackingDonation, setTrackingDonation] = useState<Donation | null>(null);
  const [volunteerPos, setVolunteerPos] = useState<{ lat: number; lng: number } | null>(null);
  const [lastUpdate, setLastUpdate] = useState<string | null>(null);
  const [routeHistory, setRouteHistory] = useState<[number, number][]>([]);
  const trackingUnsubRef = useRef<(() => void) | null>(null);

  const user = JSON.parse(localStorage.getItem('user') || '{}');

  const getRemainingQty = (d: Donation): number => {
    if (d.remainingQuantity !== undefined) return Math.max(0, Number(d.remainingQuantity));
    const total = Number(d.quantity || 0);
    const claimed = Number(d.claimedQuantity || 0);
    return Math.max(0, Number((total - claimed).toFixed(2)));
  };

  const openTracking = useCallback((donation: Donation, claimId?: string) => {
    if (trackingUnsubRef.current) trackingUnsubRef.current();
    setVolunteerPos(null);
    setLastUpdate(null);
    setRouteHistory([]);
    setTrackingDonation(donation);

    const channelId = claimId || donation.id;
    trackingUnsubRef.current = socketService.onVolunteerLocation(channelId, (loc) => {
      setVolunteerPos({ lat: loc.lat, lng: loc.lng });
      setLastUpdate(loc.timestamp);
      setRouteHistory((prev) => [...prev, [loc.lat, loc.lng]]);
    });
  }, []);

  const closeTracking = useCallback(() => {
    if (trackingUnsubRef.current) {
      trackingUnsubRef.current();
      trackingUnsubRef.current = null;
    }
    setTrackingDonation(null);
    setVolunteerPos(null);
    setLastUpdate(null);
    setRouteHistory([]);
  }, []);

  useEffect(
    () => () => {
      if (trackingUnsubRef.current) trackingUnsubRef.current();
    },
    [],
  );

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [data, claims] = await Promise.all([
        getDonations({
          role: 'ngo',
          userId: user.id,
        }),
        loadMyClaimsSafe(),
      ]);
      setDonations(data);
      setMyClaims(claims);
    } catch (err: unknown) {
      const msg = (err as { message?: string })?.message || 'Failed to load nearby surplus feed.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void Promise.resolve().then(() => load());

    const unsubscribeCreated = socketService.onDonationCreated((data) => {
      toast.success(`🍕 ${t('newFoodAlert')}: ${data.foodType}!`, {
        description: `${data.name} - ${data.location.address}`,
        duration: 5000,
      });
      void load();
    });

    const unsubscribeClaimed = socketService.onDonationClaimed((data) => {
      if (data.claimedBy && data.claimedBy !== user.id) {
        toast.info(`🔔 ${t('foodClaimedAlert')}`, {
          description:
            data.remainingQuantity !== undefined && data.remainingQuantity > 0
              ? `Portion claimed (${data.remainingQuantity} remaining)`
              : 'A donation portion was claimed',
          duration: 3000,
        });
      }
      void load();
    });

    const unsubscribeCancelled = socketService.onDonationCancelled?.((data) => {
      if (data.affectedUserIds?.includes(user.id)) {
        toast.info('Donation Cancelled by Donor', {
          description: 'A donor cancelled an unpicked donation listing.',
          duration: 4000,
        });
      }
      void load();
    });

    return () => {
      unsubscribeCreated();
      unsubscribeClaimed();
      unsubscribeCancelled?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const availableDonations = donations.filter((d) => {
    if (d.status === 'EXPIRED' || d.status === 'DELIVERED' || d.status === 'CANCELLED') {
      return false;
    }
    const rem = getRemainingQty(d);
    if (d.status === 'AVAILABLE') return true;
    return (
      (d.status === 'PARTIALLY_CLAIMED' || d.status === 'PARTIALLY_DELIVERED') &&
      rem > 0
    );
  });

  const activeClaims = myClaims.filter(
    (c) => c.status === 'CLAIMED' || c.status === 'PICKED_UP',
  );
  const getClaimStatusLabel = (status: string) => {
    switch (status?.toUpperCase()) {
      case 'CLAIMED':
        return 'Awaiting Pickup';
      case 'PICKED_UP':
        return 'Waiting for Delivery';
      case 'DELIVERED':
        return 'Delivered';
      case 'CANCELLED':
        return 'Cancelled';
      case 'EXPIRED':
        return 'Expired';
      default:
        return status;
    }
  };
  const recentClosedClaims = myClaims.filter(
    (c) => c.status === 'DELIVERED' || c.status === 'CANCELLED' || c.status === 'EXPIRED',
  );
  const pickedUpClaimsQty = Number(
    myClaims
      .filter((c) => c.status === 'PICKED_UP')
      .reduce((sum, c) => sum + Number(c.quantity || 0), 0)
      .toFixed(2),
  );
  const deliveredClaims = myClaims.filter((c) => c.status === 'DELIVERED');
  const totalClaimedQty = Number(
    myClaims
      .filter(
        (c) =>
          c.status === 'CLAIMED' ||
          c.status === 'PICKED_UP' ||
          c.status === 'DELIVERED',
      )
      .reduce((sum, c) => sum + Number(c.quantity || 0), 0)
      .toFixed(2),
  );
  const totalDeliveredQty = Number(
    deliveredClaims
      .reduce((sum, c) => sum + Number(c.quantity || 0), 0)
      .toFixed(2),
  );

  // Fallback for legacy/mocked donations when myClaims isn't present
  const incomingDonations = donations.filter(
    (d) =>
      d.claimedById === user.id &&
      (d.status === 'CLAIMED' || d.status === 'PICKED_UP' || d.status === 'FULLY_CLAIMED'),
  );
  const deliveredDonations = donations.filter(
    (d) => d.claimedById === user.id && d.status === 'DELIVERED',
  );

  const filteredAvailable = availableDonations.filter((d) => {
    if (categoryFilter === 'ALL') return true;
    if (categoryFilter === 'cooked') return d.foodType === 'cooked';
    if (categoryFilter === 'bakery') return d.foodType === 'bakery';
    return d.foodType === 'raw' || d.foodType === 'fruits';
  });

  const getTimeRemaining = (expiryTime: Date) => {
    const now = new Date();
    const remaining = new Date(expiryTime).getTime() - now.getTime();
    if (remaining <= 0) return { expired: true, urgent: false, hours: 0, minutes: 0 };

    const hours = Math.floor(remaining / (1000 * 60 * 60));
    const minutes = Math.floor((remaining % (1000 * 60 * 60)) / (1000 * 60));
    return { expired: false, urgent: hours < 3, hours, minutes };
  };

  const handleClaim = async (donationId: string) => {
    const targetDonation = donations.find((d) => d.id === donationId);
    const donationName = targetDonation?.name || 'Donation';
    const remainingQty = targetDonation ? getRemainingQty(targetDonation) : 0;
    const rawInput = claimQuantities[donationId];
    const parsedQty =
      rawInput !== undefined && rawInput !== ''
        ? Number(rawInput)
        : remainingQty;

    if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
      toast.error('Invalid quantity', {
        description: 'Please enter a claim quantity greater than 0.',
      });
      return;
    }

    if (remainingQty > 0 && parsedQty > remainingQty) {
      toast.error('Quantity exceeds availability', {
        description: `Maximum currently available is ${remainingQty} ${targetDonation?.unit || ''}.`,
      });
      return;
    }

    setClaiming(donationId);
    try {
      await claimDonation(donationId, { quantity: parsedQty });
      toast.success(`✅ ${t('foodClaimedAlert')}`, {
        description: `Claimed ${parsedQty} ${targetDonation?.unit || ''} of ${donationName}`,
        duration: 3000,
      });
      setClaimQuantities((prev) => {
        const next = { ...prev };
        delete next[donationId];
        return next;
      });
      await load();
      setSelectedDonation(null);
    } catch (err: unknown) {
      const error = err as { response?: { data?: { message?: string } }; message?: string };
      const msg =
        error?.response?.data?.message || error?.message || 'Failed to claim donation';
      toast.error('Unable to claim', { description: msg });
    } finally {
      setClaiming(null);
    }
  };

  const handleCancelClaim = async (claimId: string) => {
    setCancellingClaimId(claimId);
    try {
      await cancelClaim(claimId);
      toast.success('Claim cancelled and quantity released back to pool');
      await load();
    } catch (err: unknown) {
      const error = err as { response?: { data?: { message?: string } }; message?: string };
      toast.error('Unable to cancel claim', {
        description:
          error?.response?.data?.message || error?.message || 'Failed to cancel claim',
      });
    } finally {
      setCancellingClaimId(null);
    }
  };

  const kpiItems: KpiItem[] = [
    {
      label: 'Verification Status',
      value: user.isVerified ? 'Verified NGO' : 'Pending Approval',
      valueAccent: user.isVerified ? 'default' : 'amber',
      icon: <BadgeCheck className="w-5 h-5" />,
      iconBg: user.isVerified ? 'emerald-pill' : 'amber-pill',
    },
    {
      label: 'Your Claimed Food',
      value:
        myClaims.length > 0
          ? `${totalClaimedQty} units`
          : `${incomingDonations.length + deliveredDonations.length} claimed`,
      pill:
        myClaims.length > 0
          ? `${totalDeliveredQty} delivered`
          : `${deliveredDonations.length} delivered`,
      pillTone: 'emerald',
    },
    {
      label: 'Incoming Deliveries',
      value: `${myClaims.length > 0 ? activeClaims.length : incomingDonations.length} active routes`,
      valueAccent: 'emerald',
      pill: pickedUpClaimsQty > 0 ? `${pickedUpClaimsQty} in transit` : undefined,
      pillTone: pickedUpClaimsQty > 0 ? 'amber' : 'neutral',
      icon: <Truck className="w-5 h-5" />,
      iconBg: 'surface-high',
    },
    {
      label: t('readyToClaim'),
      value: `${availableDonations.length} available`,
      valueAccent: 'amber',
      icon: <Radar className="w-5 h-5" />,
      iconBg: 'amber-pill',
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      {/* Compact 4-Column Status & KPI Strip */}
      <KpiStrip items={kpiItems} />

      {/* Pending Verification Notice */}
      {!user.isVerified && (
        <div className="bg-amber-pill-bg/70 border border-amber-accent/40 rounded-xl px-4 py-3 flex items-center justify-between gap-4 flex-wrap">
          <div>
            <p className="text-sm font-medium text-amber-pill-text">
              {t('verificationPending')}
            </p>
            <p className="text-xs text-night-muted">
              {t('verificationPendingDesc') ||
                'Your NGO account is awaiting admin verification before claiming donations.'}
            </p>
          </div>
          <Link
            to="/dashboard/profile"
            className="px-3 py-1.5 rounded-md bg-night-surface border border-night-border text-xs font-medium text-night-text hover:bg-night-surface-high transition-colors"
          >
            {t('profile')}
          </Link>
        </div>
      )}

      {/* Main 12-Column Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 7-Col: Available Food Feed */}
        <section id="feed" className="lg:col-span-7 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="font-headline font-semibold text-xl text-night-text">
                Nearby Surplus Feed
              </h1>
              <p className="text-sm text-night-muted">
                {user.organizationName || user.name || 'NGO'} · {t('findClaimDonations')}
              </p>
            </div>

            <div className="flex items-center gap-1 bg-night-surface border border-night-border rounded-lg p-1">
              {(
                [
                  { key: 'ALL', label: `All (${availableDonations.length})` },
                  { key: 'cooked', label: 'Cooked' },
                  { key: 'bakery', label: 'Bakery' },
                  { key: 'produce', label: 'Produce' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setCategoryFilter(tab.key)}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                    categoryFilter === tab.key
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
          ) : filteredAvailable.length === 0 ? (
            <EmptyState
              icon={<Radar className="w-8 h-8" />}
              title={t('noAvailableDonations')}
            />
          ) : (
            filteredAvailable.slice(0, 6).map((donation, idx) => {
              const timeLeft = getTimeRemaining(donation.expiryTime);
              const isHighlighted = idx === 0 || timeLeft.urgent;
              const remainingQty = getRemainingQty(donation);
              const totalQty = Number(donation.quantity || 0);
              const claimedQty = Number(donation.claimedQuantity || 0);
              const inputValue =
                claimQuantities[donation.id] !== undefined
                  ? claimQuantities[donation.id]
                  : String(remainingQty);
              const numericInput = Number(inputValue);
              const isValidQty =
                Number.isFinite(numericInput) &&
                numericInput > 0 &&
                numericInput <= remainingQty;

              return (
                <article
                  key={donation.id}
                  className={`bg-night-surface border rounded-xl p-5 flex flex-col gap-4 ${
                    isHighlighted && idx === 0
                      ? 'border-emerald-bright/50'
                      : 'border-night-border'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      {idx === 0 ? (
                        <StatusPill
                          tone="amber"
                          icon={<Star className="w-3 h-3" />}
                        >
                          Priority Match
                        </StatusPill>
                      ) : (
                        <StatusPill tone={getDonationStatusTone(donation.status)}>
                          {donation.status === 'AVAILABLE' ? t('available') : donation.status.replace('_', ' ')}
                        </StatusPill>
                      )}
                      {!timeLeft.expired && (
                        <span className="text-xs text-night-muted tabular-nums">
                          {timeLeft.hours}h {timeLeft.minutes}m remaining
                        </span>
                      )}
                    </div>
                    <div className="text-right tabular-nums">
                      <span className="text-sm font-semibold text-emerald-bright">
                        {remainingQty} {donation.unit} available
                      </span>
                      {claimedQty > 0 && (
                        <p className="text-xs text-night-muted">
                          {claimedQty} / {totalQty} {donation.unit} claimed
                        </p>
                      )}
                    </div>
                  </div>

                  <div>
                    <h2 className="font-headline font-semibold text-lg text-night-text">
                      {donation.name}
                    </h2>
                    <div className="text-sm text-night-muted mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="capitalize">
                        {donation.donorName} · {donation.foodType}
                      </span>
                      <span className="font-mono text-xs tabular-nums">
                        Donation ID: {donation.id.slice(0, 8)}
                      </span>
                    </div>
                    <div className="text-xs text-night-muted mt-1.5">
                      <PickupLocationDisplay
                        address={donation.address || donation.location?.address || donation.donor?.address}
                        latitude={donation.latitude}
                        longitude={donation.longitude}
                      />
                    </div>
                  </div>

                  <div className="bg-night-surface-high border border-night-border rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-sm text-night-text">
                      <Clock className="w-4 h-4 text-emerald-bright shrink-0" />
                      <span>
                        Expires:{' '}
                        {new Date(donation.expiryTime).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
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
                      {user.isVerified && (
                        <>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              min={0.01}
                              max={remainingQty}
                              step="0.01"
                              aria-label={`Claim quantity for ${donation.name}`}
                              value={inputValue}
                              onChange={(e) =>
                                setClaimQuantities((prev) => ({
                                  ...prev,
                                  [donation.id]: e.target.value,
                                }))
                              }
                              className="w-20 bg-night-bg border border-night-border rounded-md px-2 py-1 text-xs text-night-text tabular-nums focus:outline-none focus:border-emerald-bright"
                            />
                            <span className="text-xs text-night-muted">{donation.unit}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleClaim(donation.id)}
                            disabled={claiming === donation.id || !isValidQty}
                            className="px-4 py-1.5 rounded-md bg-emerald-cta hover:bg-emerald-cta-hover disabled:opacity-50 text-white text-xs font-medium transition-colors"
                          >
                            {claiming === donation.id ? t('claiming') : t('claimThisFood')}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </section>

        {/* Right 5-Col: Incoming Deliveries & Recent Receipts */}
        <aside id="incoming" className="lg:col-span-5 flex flex-col gap-4">
          <div className="bg-night-surface border border-night-border rounded-xl p-5 flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <h2 className="font-headline font-semibold text-lg text-night-text">
                {t('yourClaimedDonations')}
              </h2>
              <span className="text-xs text-night-muted tabular-nums">
                {activeClaims.length} active
              </span>
            </div>

            {activeClaims.length === 0 && incomingDonations.length === 0 ? (
              <div className="bg-night-surface-high border border-night-border rounded-lg p-4 text-sm text-night-muted">
                {t('noClaimedDonations')}
              </div>
            ) : activeClaims.length === 0 ? (
              incomingDonations.map((donation) => (
                <div
                  key={donation.id}
                  className="bg-night-surface-high border border-night-border rounded-lg p-4 flex flex-col gap-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-night-muted tabular-nums">
                      #{donation.id.slice(0, 8)}
                    </span>
                    <StatusPill tone={getDonationStatusTone(donation.status)}>
                      {getClaimStatusLabel(donation.status)}
                    </StatusPill>
                  </div>
                  <div>
                    <h3 className="font-semibold text-sm text-night-text">
                      {donation.name} ({donation.quantity} {donation.unit})
                    </h3>
                    <p className="text-xs text-night-muted mt-0.5">
                      {donation.donorName}
                    </p>
                  </div>
                </div>
              ))
            ) : (
              activeClaims.map((claim) => {
                const parent = claim.donation;
                const unitLabel = parent?.unit || 'units';
                return (
                  <div
                    key={claim.id}
                    className="bg-night-surface-high border border-night-border rounded-lg p-4 flex flex-col gap-3"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 text-xs text-night-muted tabular-nums font-mono flex-wrap">
                        <span>Claim #{claim.id.slice(0, 8)}</span>
                        <span>·</span>
                        <span>Donation ID: {(claim.donationId || parent?.id || '').slice(0, 8)}</span>
                      </div>
                      <StatusPill tone={getDonationStatusTone(claim.status)}>
                        {getClaimStatusLabel(claim.status)}
                      </StatusPill>
                    </div>
                    <div>
                      <h3 className="font-semibold text-sm text-night-text">
                        {parent?.name || 'Food Donation'} ({claim.quantity} {unitLabel})
                      </h3>
                      <p className="text-xs text-night-muted mt-0.5">
                        {parent?.donorName || 'Donor'}
                        {claim.volunteer?.name
                          ? ` · Volunteer: ${claim.volunteer.name}`
                          : claim.volunteerId
                            ? ` · Volunteer: ${claim.volunteerId.slice(0, 8)}`
                            : ' · Volunteer assignment in progress'}
                      </p>
                    </div>
                    <div className="pt-3 border-t border-night-border flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        {parent && (
                          <button
                            type="button"
                            onClick={() => openTracking(parent, claim.id)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-night-border bg-night-bg text-emerald-bright hover:bg-night-surface text-xs font-medium transition-colors"
                          >
                            <Navigation2 className="w-3.5 h-3.5" />
                            <span>Track Live</span>
                          </button>
                        )}
                        {claim.status === 'CLAIMED' && (
                          <button
                            type="button"
                            disabled={cancellingClaimId === claim.id}
                            onClick={() => void handleCancelClaim(claim.id)}
                            className="px-3 py-1.5 rounded-md border border-red-800/50 bg-red-950/40 text-red-300 hover:bg-red-950/70 disabled:opacity-50 text-xs font-medium transition-colors"
                          >
                            {cancellingClaimId === claim.id ? 'Cancelling…' : 'Cancel Claim'}
                          </button>
                        )}
                      </div>
                      {parent && (
                        <button
                          type="button"
                          onClick={() => {
                            setCurrentImageIndex(0);
                            setSelectedDonation(parent);
                          }}
                          className="px-3 py-1.5 rounded-md border border-night-border bg-night-bg text-night-text hover:bg-night-surface text-xs font-medium transition-colors"
                        >
                          {t('viewDetails')}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Recent Receipts */}
          <div
            id="history"
            className="bg-night-surface border border-night-border rounded-xl p-5 flex flex-col gap-3"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-headline font-semibold text-lg text-night-text">
                Recent Receipts
              </h2>
              <Link
                to="/dashboard/history"
                className="text-xs font-medium text-emerald-pill-text hover:underline"
              >
                {t('viewAll')}
              </Link>
            </div>

            {recentClosedClaims.length === 0 ? (
              <p className="text-sm text-night-muted py-2">
                Completed deliveries will appear here.
              </p>
            ) : (
              <div className="divide-y divide-night-border">
                {recentClosedClaims.slice(0, 5).map((claim) => (
                  <div
                    key={claim.id}
                    className="py-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-night-text truncate">
                        {claim.donation?.name || 'Food Delivery'} ({claim.quantity}{' '}
                        {claim.donation?.unit || 'units'})
                      </p>
                      <p className="text-xs text-night-muted tabular-nums font-mono">
                        Claim #{claim.id.slice(0, 8)} · Donation ID:{' '}
                        {(claim.donationId || claim.donation?.id || '').slice(0, 8)} ·{' '}
                        {claim.donation?.donorName || 'Donor'}
                      </p>
                    </div>
                    <StatusPill tone={getDonationStatusTone(claim.status)}>
                      {getClaimStatusLabel(claim.status)}
                    </StatusPill>
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Detail Modal */}
      {selectedDonation && (
        <div
          className="fixed inset-0 z-[2000] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label={selectedDonation.name}
        >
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

              <div className="space-y-3 flex-1 overflow-y-auto">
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

                <div>
                  <p className="text-xs text-night-muted mb-1">{t('pickupLocation')}</p>
                  <div className="text-sm text-night-text">
                    <PickupLocationDisplay
                      address={
                        selectedDonation.address ||
                        selectedDonation.location?.address ||
                        selectedDonation.donor?.address
                      }
                      latitude={selectedDonation.latitude}
                      longitude={selectedDonation.longitude}
                    />
                  </div>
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

              <div className="mt-6 pt-4 border-t border-night-border">
                {!user.isVerified ? (
                  <div className="text-center p-3 bg-amber-pill-bg/70 text-amber-pill-text rounded-lg text-sm font-medium border border-amber-accent/30">
                    {t('verificationPending')} —{' '}
                    {t('verificationPendingDesc') ||
                      'You cannot claim donations until your account is verified.'}
                  </div>
                ) : getRemainingQty(selectedDonation) > 0 &&
                  selectedDonation.status !== 'EXPIRED' &&
                  selectedDonation.status !== 'CANCELLED' &&
                  selectedDonation.status !== 'DELIVERED' ? (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-3 bg-night-surface-high border border-night-border rounded-lg p-3">
                      <div>
                        <label
                          htmlFor="modal-claim-qty"
                          className="text-xs font-medium text-night-muted block"
                        >
                          Quantity to claim (max {getRemainingQty(selectedDonation)} {selectedDonation.unit})
                        </label>
                        <input
                          id="modal-claim-qty"
                          type="number"
                          min={0.01}
                          max={getRemainingQty(selectedDonation)}
                          step="0.01"
                          value={
                            claimQuantities[selectedDonation.id] !== undefined
                              ? claimQuantities[selectedDonation.id]
                              : String(getRemainingQty(selectedDonation))
                          }
                          onChange={(e) =>
                            setClaimQuantities((prev) => ({
                              ...prev,
                              [selectedDonation.id]: e.target.value,
                            }))
                          }
                          className="mt-1 w-32 bg-night-bg border border-night-border rounded-md px-3 py-1.5 text-sm text-night-text tabular-nums focus:outline-none focus:border-emerald-bright"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setClaimQuantities((prev) => ({
                            ...prev,
                            [selectedDonation.id]: String(getRemainingQty(selectedDonation)),
                          }))
                        }
                        className="px-3 py-1.5 rounded-md border border-night-border bg-night-bg text-xs text-emerald-bright hover:bg-night-surface transition-colors"
                      >
                        Max ({getRemainingQty(selectedDonation)})
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleClaim(selectedDonation.id)}
                      disabled={claiming === selectedDonation.id}
                      className="w-full py-2.5 bg-emerald-cta hover:bg-emerald-cta-hover text-white rounded-md font-medium text-sm transition-colors flex items-center justify-center gap-2"
                    >
                      <MapPin className="w-4 h-4" />
                      <span>
                        {claiming === selectedDonation.id ? t('claiming') : t('claimThisFood')}
                      </span>
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="text-center p-2.5 bg-amber-pill-bg/70 text-amber-pill-text rounded-lg text-sm font-medium border border-amber-accent/30">
                      {selectedDonation.status === 'DELIVERED'
                        ? t('delivered')
                        : selectedDonation.status === 'EXPIRED'
                          ? 'Expired'
                          : selectedDonation.status === 'CANCELLED'
                            ? 'Cancelled by Donor'
                            : t('alreadyClaimed')}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedDonation(null);
                        setCurrentImageIndex(0);
                        openTracking(selectedDonation);
                      }}
                      className="w-full py-2.5 bg-emerald-cta hover:bg-emerald-cta-hover text-white rounded-md font-medium text-sm transition-colors flex items-center justify-center gap-2"
                    >
                      <Navigation2 className="w-4 h-4" />
                      <span>Track Volunteer Live</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Live Volunteer Tracking Modal */}
      {trackingDonation && (
        <div className="fixed inset-0 z-[2100] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="bg-night-surface border border-night-border rounded-xl w-full max-w-xl shadow-2xl">
            <div className="flex items-center justify-between p-5 border-b border-night-border">
              <div>
                <h2 className="font-headline text-lg font-semibold text-night-text flex items-center gap-2">
                  <Navigation2 className="w-5 h-5 text-emerald-bright" />
                  <span>Live Volunteer Tracking</span>
                </h2>
                <p className="text-sm text-night-muted mt-0.5">{trackingDonation.name}</p>
              </div>
              <div className="flex items-center gap-3">
                {volunteerPos && (
                  <StatusPill tone="emerald" icon={<Radio className="w-3 h-3 animate-pulse" />}>
                    Live
                  </StatusPill>
                )}
                <button
                  type="button"
                  onClick={closeTracking}
                  className="p-1.5 hover:bg-night-surface-high rounded-md text-night-muted hover:text-night-text transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-5">
              {volunteerPos ? (
                <>
                  <div
                    className="rounded-xl overflow-hidden border border-night-border"
                    style={{ height: 350 }}
                  >
                    <MapContainer
                      center={[volunteerPos.lat, volunteerPos.lng]}
                      zoom={15}
                      style={{ height: '100%', width: '100%' }}
                      zoomControl={true}
                    >
                      <TileLayer
                        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
                        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                      />
                      <MapFollower position={[volunteerPos.lat, volunteerPos.lng]} />

                      {routeHistory.length > 1 && (
                        <Polyline
                          positions={routeHistory}
                          pathOptions={{
                            color: '#4ADE80',
                            weight: 4,
                            opacity: 0.8,
                            dashArray: '8 6',
                          }}
                        />
                      )}

                      {routeHistory.length > 0 && (
                        <Marker position={routeHistory[0]} icon={pickupIcon} />
                      )}

                      <Marker
                        position={[volunteerPos.lat, volunteerPos.lng]}
                        icon={volunteerIcon}
                      />

                      {trackingDonation?.location?.lat && trackingDonation?.location?.lng && (
                        <Marker
                          position={[
                            trackingDonation.location.lat,
                            trackingDonation.location.lng,
                          ]}
                          icon={pickupIcon}
                        />
                      )}
                    </MapContainer>
                  </div>
                  <div className="flex items-center justify-between mt-3">
                    <p className="text-xs text-night-muted tabular-nums">
                      {volunteerPos.lat.toFixed(5)}, {volunteerPos.lng.toFixed(5)}
                    </p>
                    <div className="flex items-center gap-3">
                      {routeHistory.length > 1 && (
                        <span className="text-xs text-emerald-bright tabular-nums">
                          {routeHistory.length} points tracked
                        </span>
                      )}
                      {lastUpdate && (
                        <p className="text-xs text-night-muted tabular-nums">
                          Updated{' '}
                          {new Date(lastUpdate).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                          })}
                        </p>
                      )}
                    </div>
                  </div>
                </>
              ) : (
                <div
                  className="rounded-xl border border-night-border bg-night-bg p-10 flex items-center justify-center"
                  style={{ height: 350 }}
                >
                  <div className="text-center">
                    <Navigation2 className="w-10 h-10 text-night-muted mx-auto mb-3 animate-pulse" />
                    <p className="text-night-text font-medium text-sm">
                      Waiting for volunteer to share location…
                    </p>
                    <p className="text-xs text-night-muted mt-1">
                      The map will appear once the volunteer starts sharing GPS coordinates.
                    </p>
                  </div>
                </div>
              )}
            </div>

            <div className="px-5 pb-5">
              <div className="p-3 bg-night-surface-high rounded-lg border border-night-border">
                <p className="text-xs text-night-muted uppercase tracking-wider mb-1">
                  Pickup Location
                </p>
                <p className="text-sm text-night-text">
                  {trackingDonation.location?.address || 'Unknown'}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
