import { useEffect, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  getMyDeliveries,
  updateDonationStatus,
  markAsDelivered,
  updateClaimStatus,
  deliverClaim,
  getUserProfile,
  updateUserProfile,
  getCompletedTrips,
  toggleAvailability,
  type Donation,
  type VolunteerDeliveryRecord,
  type User,
} from '../../services/api';
import { socketService } from '../../services/socket';
import {
  CheckCircle2,
  X,
  ChevronLeft,
  ChevronRight,
  Image as ImageIcon,
  Navigation,
  Truck,
  Package,
  Award,
  ToggleLeft,
  ToggleRight,
  Car,
  Bike,
  Star,
  AlertTriangle,
  Zap,
  Clock,
} from 'lucide-react';
import { toast } from 'sonner';
import { KpiStrip, type KpiItem } from '../../components/mealbridge/KpiStrip';
import { StatusPill } from '../../components/mealbridge/StatusPill';
import { LoadingState, EmptyState, ErrorState } from '../../components/mealbridge/WorkspaceState';
import { PickupLocationDisplay } from '../../components/mealbridge/PickupLocationDisplay';
import { buildGoogleMapsDirectionsUrl } from '../../services/geocoding';

type MissionFilter = 'ALL' | 'CLAIMED' | 'PICKED_UP';

function getTimeRemaining(expiryTime: Date) {
  const remaining = new Date(expiryTime).getTime() - Date.now();
  const hours = Math.floor(remaining / (1000 * 60 * 60));
  const minutes = Math.floor((remaining % (1000 * 60 * 60)) / (1000 * 60));
  return { hours, minutes, urgent: hours < 3, expired: remaining <= 0 };
}

function openGoogleMaps(address: string, lat?: number, lng?: number) {
  const url = buildGoogleMapsDirectionsUrl(lat, lng, address);
  if (url) {
    window.open(url, '_blank');
  }
}

function AvailabilityToggle({
  isAvailable,
  onToggle,
  loading,
  t,
}: {
  isAvailable: boolean;
  onToggle: () => void;
  loading: boolean;
  t: (key: string) => string;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={loading}
      title="Controls whether you receive new automatic mission assignments. Existing assigned missions remain active."
      className={`inline-flex items-center gap-2.5 px-4 py-2 rounded-md border text-sm font-medium transition-colors ${
        isAvailable
          ? 'bg-emerald-pill-bg border-emerald-bright/50 text-emerald-pill-text hover:bg-emerald-cta/30'
          : 'bg-night-surface-high border-night-border text-night-muted hover:text-night-text'
      }`}
    >
      {loading ? (
        <span className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
      ) : isAvailable ? (
        <ToggleRight className="w-4 h-4 text-emerald-bright" />
      ) : (
        <ToggleLeft className="w-4 h-4" />
      )}
      <span>{isAvailable ? t('availableForPickups') : t('unavailable')}</span>
    </button>
  );
}

function VehicleProfile({
  user,
  onSave,
  t,
}: {
  user: User;
  onSave: (data: { vehicleType?: string; vehicleNumber?: string }) => Promise<void>;
  t: (key: string) => string;
}) {
  const [editing, setEditing] = useState(false);
  const [vehicleType, setVehicleType] = useState(user.vehicleType || '');
  const [vehicleNumber, setVehicleNumber] = useState(user.vehicleNumber || '');
  const [saving, setSaving] = useState(false);

  const vehicles = [
    { value: 'bike', label: t('bike') },
    { value: 'car', label: t('car') },
    { value: 'van', label: t('van') },
    { value: 'bicycle', label: t('bicycle') },
    { value: 'walk', label: t('onFoot') },
  ];

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave({ vehicleType, vehicleNumber });
      setEditing(false);
      toast.success(t('vehicleUpdated'));
    } catch {
      toast.error(t('vehicleSaveFailed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-night-surface border border-night-border rounded-xl p-5 flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Car className="w-4 h-4 text-emerald-bright shrink-0" />
          <h2 className="font-headline font-semibold text-lg text-night-text truncate">
            {t('vehicleDetails')}
          </h2>
        </div>
        {!editing && (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="text-xs text-night-muted hover:text-night-text border border-night-border bg-night-surface-high rounded-md px-2.5 py-1 transition-colors"
          >
            {t('edit')}
          </button>
        )}
      </div>

      {editing ? (
        <div className="space-y-3">
          <div>
            <label className="text-xs text-night-muted mb-1.5 block">{t('vehicleType')}</label>
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
              {vehicles.map((v) => (
                <button
                  key={v.value}
                  type="button"
                  onClick={() => setVehicleType(v.value)}
                  className={`py-2 px-1.5 rounded-md border text-xs font-medium transition-colors truncate ${
                    vehicleType === v.value
                      ? 'bg-emerald-pill-bg border-emerald-bright/60 text-emerald-pill-text'
                      : 'bg-night-surface-high border-night-border text-night-muted hover:text-night-text'
                  }`}
                >
                  {v.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="text-xs text-night-muted mb-1.5 block">
              {t('vehicleNumber')} <span className="opacity-70">({t('optional')})</span>
            </label>
            <input
              value={vehicleNumber}
              onChange={(e) => setVehicleNumber(e.target.value)}
              placeholder="e.g. TN 09 AB 1234"
              className="w-full bg-night-surface-high border border-night-border rounded-md px-3 py-2 text-sm text-night-text placeholder:text-night-muted focus:outline-none focus:border-emerald-bright"
            />
          </div>

          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="flex-1 py-2 bg-emerald-cta hover:bg-emerald-cta-hover text-white rounded-md text-xs font-medium transition-colors"
            >
              {saving ? t('saving') : t('save')}
            </button>
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="px-3.5 py-2 bg-night-surface-high border border-night-border text-night-muted hover:text-night-text rounded-md text-xs font-medium transition-colors"
            >
              {t('cancel')}
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-night-surface-high border border-night-border rounded-lg p-3.5 flex items-center justify-between gap-3">
          {user.vehicleType ? (
            <>
              <div>
                <p className="text-sm font-medium text-night-text capitalize">{user.vehicleType}</p>
                <p className="text-xs text-night-muted mt-0.5 tabular-nums">
                  {user.vehicleNumber || 'No plate number added'}
                </p>
              </div>
              <StatusPill tone="emerald">Ready</StatusPill>
            </>
          ) : (
            <p className="text-sm text-night-muted">{t('noVehicleAdded')}</p>
          )}
        </div>
      )}
    </div>
  );
}

function CompletedTrips({
  userId,
  refreshKey,
  t,
}: {
  userId: string;
  refreshKey: number;
  t: (key: string) => string;
}) {
  const [trips, setTrips] = useState<Donation[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getCompletedTrips(userId)
      .then(setTrips)
      .catch(() => setTrips([]))
      .finally(() => setLoading(false));
  }, [userId, refreshKey]);

  if (loading) {
    return <div className="py-6 text-center text-night-muted text-sm">{t('loading')}</div>;
  }

  if (trips.length === 0) {
    return (
      <div className="py-6 text-center">
        <p className="text-night-muted text-sm">{t('noCompletedTrips')}</p>
        <p className="text-night-muted/70 text-xs mt-1">{t('completeFirstDelivery')}</p>
      </div>
    );
  }

  return (
    <div className="divide-y divide-night-border">
      {trips.slice(0, 5).map((trip) => (
        <div key={trip.id} className="py-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-night-text truncate">
              {trip.name} ({trip.quantity} {trip.unit})
            </p>
            <p className="text-xs text-night-muted tabular-nums" title={trip.id}>
              Donation ID: {trip.id.slice(0, 8)} · {trip.donorName}
              {(trip as unknown as { deliveredAt?: string }).deliveredAt
                ? ` · ${new Date(
                    (trip as unknown as { deliveredAt?: string }).deliveredAt as string,
                  ).toLocaleDateString()}`
                : ''}
            </p>
          </div>
          <StatusPill tone="emerald">{t('delivered')}</StatusPill>
        </div>
      ))}
    </div>
  );
}

function DetailModal({
  donation,
  processingId,
  onPickup,
  onDelivery,
  onClose,
  t,
}: {
  donation: VolunteerDeliveryRecord;
  processingId: string | null;
  onPickup: (id: string) => void;
  onDelivery: (id: string) => void;
  onClose: () => void;
  t: (key: string) => string;
}) {
  const [imgIndex, setImgIndex] = useState(0);
  const activeTaskId = donation.claimId || donation.id;
  const isProcessing = processingId === activeTaskId;

  return (
    <div className="fixed inset-0 z-[2000] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
      <div className="bg-night-surface border border-night-border rounded-xl w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-2xl">
        <div className="flex items-center justify-between p-5 border-b border-night-border">
          <div>
            <h3 className="font-headline text-lg font-semibold text-night-text">{donation.name}</h3>
            <p className="text-sm text-emerald-bright mt-0.5 tabular-nums">
              {donation.quantity} {donation.unit} · {donation.foodType}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 hover:bg-night-surface-high rounded-md text-night-muted hover:text-night-text transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="relative w-full h-48 bg-night-bg">
          {donation.imageUrls?.length > 0 ? (
            <>
              <img
                src={donation.imageUrls[imgIndex]}
                alt={donation.name}
                className="w-full h-full object-cover"
              />
              {donation.imageUrls.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setImgIndex(
                        (p) => (p - 1 + donation.imageUrls.length) % donation.imageUrls.length,
                      )
                    }
                    className="absolute left-2 top-1/2 -translate-y-1/2 bg-night-bg/80 hover:bg-night-surface text-night-text p-1.5 rounded-full"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setImgIndex((p) => (p + 1) % donation.imageUrls.length)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 bg-night-bg/80 hover:bg-night-surface text-night-text p-1.5 rounded-full"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                  <span className="absolute bottom-2 right-2 bg-night-bg/80 border border-night-border text-night-text text-xs px-2 py-0.5 rounded tabular-nums">
                    {imgIndex + 1}/{donation.imageUrls.length}
                  </span>
                </>
              )}
            </>
          ) : (
            <div className="flex flex-col items-center justify-center h-full text-night-muted">
              <ImageIcon className="w-10 h-10 mb-2 opacity-60" />
              <span className="text-sm">{t('noImage')}</span>
            </div>
          )}
        </div>

        <div className="p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <StatusPill tone={donation.status === 'PICKED_UP' ? 'emerald' : 'amber'}>
              {donation.status === 'PICKED_UP' ? t('enRouteToNGO') : t('readyForPickup')}
            </StatusPill>
            <span className="text-xs text-night-muted tabular-nums font-mono" title={donation.id}>
              Donation ID: {donation.id.slice(0, 8)}
            </span>
          </div>

          <div className="bg-night-surface-high border border-night-border rounded-lg p-3.5 space-y-2">
            <p className="text-xs font-medium text-night-muted uppercase tracking-wide">
              {t('pickupLocation')}
            </p>
            <div className="text-sm text-night-text">
              <PickupLocationDisplay
                address={donation.address || donation.location?.address || donation.donor?.address}
                latitude={donation.latitude}
                longitude={donation.longitude}
                emptyLabel={t('addressNotAvailable')}
              />
            </div>
            {donation.ngo && (
              <div className="pt-2 border-t border-night-border space-y-1">
                <p className="text-xs font-medium text-night-muted uppercase tracking-wide">
                  NGO Delivery Destination
                </p>
                <div className="text-sm text-night-text">
                  <PickupLocationDisplay
                    address={donation.ngo.address}
                    latitude={donation.ngo.latitude}
                    longitude={donation.ngo.longitude}
                    emptyLabel="NGO address not provided"
                  />
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={() =>
                openGoogleMaps(
                  donation.status === 'PICKED_UP'
                    ? donation.ngo?.address || ''
                    : donation.address || donation.location?.address || '',
                  donation.status === 'PICKED_UP' ? (donation.ngo?.latitude ?? undefined) : donation.latitude,
                  donation.status === 'PICKED_UP' ? (donation.ngo?.longitude ?? undefined) : donation.longitude,
                )
              }
              className="w-full mt-1 flex items-center justify-center gap-2 py-2 bg-night-bg hover:bg-night-surface text-emerald-bright border border-night-border rounded-md text-xs font-medium transition-colors"
            >
              <Navigation className="w-3.5 h-3.5" />
              <span>{donation.status === 'PICKED_UP' ? 'Navigate to NGO' : t('getDirectionsToDonor')}</span>
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="bg-night-surface-high border border-night-border rounded-lg p-3">
              <p className="text-xs text-night-muted mb-1">{t('donor')}</p>
              <p className="text-sm text-night-text font-medium">{donation.donorName}</p>
            </div>
            <div className="bg-night-surface-high border border-night-border rounded-lg p-3">
              <p className="text-xs text-night-muted mb-1">
                {donation.ngo ? 'Receiving NGO' : t('expiry')}
              </p>
              <p className="text-sm text-night-text font-medium tabular-nums">
                {donation.ngo
                  ? donation.ngo.organizationName || donation.ngo.name
                  : new Date(donation.expiryTime).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
              </p>
            </div>
          </div>

          {donation.description && (
            <div className="bg-night-surface-high border border-night-border rounded-lg p-3">
              <p className="text-xs text-night-muted mb-1">{t('notes')}</p>
              <p className="text-sm text-night-text">{donation.description}</p>
            </div>
          )}

          <div className="flex gap-3 pt-1">
            {donation.status === 'CLAIMED' && (
              <button
                type="button"
                onClick={() => {
                  onPickup(activeTaskId);
                  onClose();
                }}
                disabled={isProcessing}
                className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-emerald-cta hover:bg-emerald-cta-hover text-white rounded-md text-sm font-medium transition-colors"
              >
                <Package className="w-4 h-4" />
                <span>{isProcessing ? t('processing') : t('confirmPickup')}</span>
              </button>
            )}
            {donation.status === 'PICKED_UP' && (
              <button
                type="button"
                onClick={() => {
                  onDelivery(activeTaskId);
                  onClose();
                }}
                disabled={isProcessing}
                className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-emerald-cta hover:bg-emerald-cta-hover text-white rounded-md text-sm font-medium transition-colors"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{isProcessing ? t('processing') : t('confirmDelivery')}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function VolunteerDashboard() {
  const { t } = useTranslation();
  const [donations, setDonations] = useState<VolunteerDeliveryRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<MissionFilter>('ALL');
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [selectedDonation, setSelectedDonation] = useState<VolunteerDeliveryRecord | null>(null);
  const [profile, setProfile] = useState<User | null>(null);
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
  const [completedRefreshKey, setCompletedRefreshKey] = useState(0);

  const user = JSON.parse(localStorage.getItem('user') || '{}');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const assigned = await getMyDeliveries();
      setDonations(
        assigned.filter((d) => d.status === 'CLAIMED' || d.status === 'PICKED_UP'),
      );
    } catch (err: unknown) {
      const errObj = err as { response?: { data?: { message?: string } }; message?: string };
      const msg =
        errObj.response?.data?.message || errObj.message || 'Failed to load assigned tasks.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadProfile = useCallback(async () => {
    try {
      const p = await getUserProfile();
      setProfile(p);
      const currentStored = JSON.parse(localStorage.getItem('user') || '{}');
      localStorage.setItem(
        'user',
        JSON.stringify({
          ...currentStored,
          isAvailable: p.isAvailable,
          vehicleType: p.vehicleType,
          vehicleNumber: p.vehicleNumber,
        }),
      );
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(() => {
      void load();
      void loadProfile();
    });

    const unsubCreated = socketService.onDonationCreated((data) => {
      toast.info(`🍕 ${t('newDonationNearby')}: ${data.name}`, { duration: 4000 });
    });

    const unsubClaimed = socketService.onDonationClaimed(() => {
      void load();
    });

    const unsubAssigned = socketService.onVolunteerAssigned((data) => {
      if (data.volunteerId === user.id) {
        toast.success(`🚗 ${t('newAssignment')}: ${data.donationName}`, {
          description: `${t('pickupFrom')}: ${data.donorAddress}`,
          duration: 7000,
        });
        void load();
      }
    });

    return () => {
      unsubCreated();
      unsubClaimed();
      unsubAssigned();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, loadProfile]);

  const handleToggleAvailability = async () => {
    setAvailabilityLoading(true);
    try {
      const current = profile?.isAvailable ?? false;
      await toggleAvailability(!current);
      setProfile((p) => (p ? { ...p, isAvailable: !current } : p));
      toast.success(current ? t('nowUnavailable') : t('nowAvailable'));
    } catch {
      toast.error(t('availabilityUpdateFailed'));
    } finally {
      setAvailabilityLoading(false);
    }
  };

  const handleSaveVehicle = async (data: { vehicleType?: string; vehicleNumber?: string }) => {
    const payload: Record<string, string> = {};
    if (data.vehicleType) payload.vehicleType = data.vehicleType;
    if (data.vehicleNumber) payload.vehicleNumber = data.vehicleNumber;
    await updateUserProfile(payload);
    setProfile((p) => (p ? { ...p, ...data } : p));
  };

  const handleConfirmPickup = async (taskIdOrDonationId: string) => {
    const task = donations.find(
      (d) => d.claimId === taskIdOrDonationId || d.id === taskIdOrDonationId,
    );
    const activeKey = task?.claimId || taskIdOrDonationId;
    setProcessingId(activeKey);
    try {
      if (task?.claimId && typeof updateClaimStatus === 'function') {
        await updateClaimStatus(task.claimId, 'PICKED_UP');
      } else {
        await updateDonationStatus(taskIdOrDonationId, 'PICKED_UP');
      }
      toast.success(t('pickupConfirmed'));
      setSelectedDonation(null);
      await load();
    } catch (error: unknown) {
      const err = error as { response?: { data?: { message?: string } }; message?: string };
      toast.error(err.response?.data?.message || err.message || t('pickupFailed'));
    } finally {
      setProcessingId(null);
    }
  };

  const handleConfirmDelivery = async (taskIdOrDonationId: string) => {
    const task = donations.find(
      (d) => d.claimId === taskIdOrDonationId || d.id === taskIdOrDonationId,
    );
    const activeKey = task?.claimId || taskIdOrDonationId;
    setProcessingId(activeKey);
    try {
      if (task?.claimId && typeof deliverClaim === 'function') {
        await deliverClaim(task.claimId);
      } else {
        await markAsDelivered(taskIdOrDonationId);
      }
      toast.success(`🎉 ${t('deliveryConfirmed')}`, { duration: 5000 });
      setSelectedDonation(null);
      setCompletedRefreshKey((k) => k + 1);
      await load();
      await loadProfile();
    } catch (error: unknown) {
      const err = error as { response?: { data?: { message?: string } }; message?: string };
      toast.error(err.response?.data?.message || err.message || t('deliveryFailed'));
    } finally {
      setProcessingId(null);
    }
  };

  const activeTasks = donations.filter(
    (d) => d.status === 'CLAIMED' || d.status === 'PICKED_UP',
  );
  const pickedUpCount = donations.filter((d) => d.status === 'PICKED_UP').length;
  const filteredTasks = activeTasks.filter((d) =>
    filter === 'ALL' ? true : d.status === filter,
  );

  const isAcceptingNew = profile?.isAvailable ?? false;
  const availabilityPill =
    pickedUpCount > 0
      ? 'On Delivery'
      : activeTasks.length > 0
        ? 'Mission Assigned'
        : isAcceptingNew
          ? 'Accepting Assignments'
          : 'Standby';

  const kpiItems: KpiItem[] = [
    {
      label: 'Courier Duty Status',
      value: isAcceptingNew ? 'Available' : 'Not Accepting Assignments',
      valueAccent: isAcceptingNew ? 'emerald' : 'default',
      pill: availabilityPill,
      pillTone: isAcceptingNew || pickedUpCount > 0 ? 'emerald' : 'neutral',
    },
    {
      label: t('activeTasks'),
      value: `${activeTasks.length} missions`,
      icon: <Truck className="w-5 h-5" />,
      iconBg: 'emerald-pill',
    },
    {
      label: t('enRoute'),
      value: `${pickedUpCount} in transit`,
      valueAccent: pickedUpCount > 0 ? 'amber' : 'default',
      icon: <Package className="w-5 h-5" />,
      iconBg: 'amber-pill',
    },
    {
      label: t('karmaPoints'),
      value: `${profile?.karmaPoints ?? user.karmaPoints ?? 0} pts`,
      pill: `${profile?.badges?.length ?? 0} ${t('badges').toLowerCase()}`,
      pillTone: 'emerald',
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      {/* Compact 4-Column Status & KPI Strip */}
      <KpiStrip items={kpiItems} />

      {/* Main 12-Column Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 7-Col: Active Pickup & Delivery Missions */}
        <section className="lg:col-span-7 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="font-headline font-semibold text-xl text-night-text">
                {t('volunteerDashboard')}
              </h1>
              <p className="text-sm text-night-muted">{t('managePickupsDeliveries')}</p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex items-center gap-1 bg-night-surface border border-night-border rounded-lg p-1">
                {(
                  [
                    { key: 'ALL', label: `All (${activeTasks.length})` },
                    { key: 'CLAIMED', label: t('awaitingPickup') },
                    { key: 'PICKED_UP', label: t('enRoute') },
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
              <AvailabilityToggle
                isAvailable={profile?.isAvailable ?? false}
                onToggle={handleToggleAvailability}
                loading={availabilityLoading}
                t={t}
              />
            </div>
          </div>

          {!isAcceptingNew && activeTasks.length > 0 && (
            <div className="bg-night-surface border border-night-border rounded-lg px-4 py-2.5 text-xs text-night-muted">
              Not accepting new assignments — your existing assigned missions below remain active and actionable.
            </div>
          )}

          {loading ? (
            <LoadingState message={t('loading')} />
          ) : error ? (
            <ErrorState message={error} onRetry={() => void load()} />
          ) : filteredTasks.length === 0 ? (
            <EmptyState
              icon={<Bike className="w-8 h-8" />}
              title={t('noActiveTasks')}
              description={
                profile?.isAvailable ? t('waitingForAssignment') : t('toggleAvailabilityHint')
              }
            />
          ) : (
            filteredTasks.map((donation, idx) => {
              const timeLeft = getTimeRemaining(donation.expiryTime);
              const taskKey = donation.claimId || donation.id;
              const isProcessing = processingId === taskKey;

              return (
                <article
                  key={taskKey}
                  className={`bg-night-surface border rounded-xl p-5 flex flex-col gap-4 ${
                    idx === 0 || donation.status === 'PICKED_UP'
                      ? 'border-emerald-bright/50'
                      : 'border-night-border'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <StatusPill tone={donation.status === 'PICKED_UP' ? 'emerald' : 'amber'}>
                        {donation.status === 'PICKED_UP' ? t('enRoute') : t('awaitingPickup')}
                      </StatusPill>
                      {timeLeft.urgent && !timeLeft.expired && (
                        <StatusPill tone="amber" icon={<AlertTriangle className="w-3 h-3" />}>
                          {t('expiresIn')} {timeLeft.hours}h {timeLeft.minutes}m
                        </StatusPill>
                      )}
                      {donation.claimId && (
                        <span
                          className="text-xs text-night-muted tabular-nums font-mono"
                          title={donation.claimId}
                        >
                          Claim ID: {donation.claimId.slice(0, 8)}
                        </span>
                      )}
                      <span
                        className="text-xs text-night-muted tabular-nums font-mono"
                        title={donation.id}
                      >
                        Donation ID: {donation.id.slice(0, 8)}
                      </span>
                    </div>
                    <span className="text-sm font-semibold text-emerald-bright tabular-nums">
                      {donation.quantity} {donation.unit}
                    </span>
                  </div>

                  <div>
                    <h2 className="font-headline font-semibold text-lg text-night-text">
                      {donation.name}
                    </h2>
                    <p className="text-sm text-night-muted mt-0.5">
                      Donor: {donation.donorName}
                      {donation.ngo?.organizationName || donation.ngo?.name
                        ? ` · NGO: ${donation.ngo.organizationName || donation.ngo.name}`
                        : donation.claimedById
                          ? ` · NGO ID: ${donation.claimedById.slice(0, 8)}`
                          : ''}
                    </p>
                  </div>

                  <div className="bg-night-surface-high border border-night-border rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="text-sm text-night-text min-w-0">
                      <PickupLocationDisplay
                        address={
                          donation.status === 'PICKED_UP'
                            ? donation.ngo?.address
                            : donation.address || donation.location?.address || donation.donor?.address
                        }
                        latitude={
                          donation.status === 'PICKED_UP'
                            ? donation.ngo?.latitude
                            : donation.latitude
                        }
                        longitude={
                          donation.status === 'PICKED_UP'
                            ? donation.ngo?.longitude
                            : donation.longitude
                        }
                        emptyLabel={t('addressNotAvailable')}
                      />
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() =>
                          openGoogleMaps(
                            donation.status === 'PICKED_UP'
                              ? donation.ngo?.address || ''
                              : donation.address || donation.location?.address || '',
                            donation.status === 'PICKED_UP'
                              ? (donation.ngo?.latitude ?? undefined)
                              : donation.latitude,
                            donation.status === 'PICKED_UP'
                              ? (donation.ngo?.longitude ?? undefined)
                              : donation.longitude,
                          )
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-night-border bg-night-bg text-night-text hover:bg-night-surface text-xs font-medium transition-colors"
                      >
                        <Navigation className="w-3.5 h-3.5" />
                        <span>{t('directions')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedDonation(donation)}
                        className="px-3 py-1.5 rounded-md border border-night-border bg-night-bg text-night-text hover:bg-night-surface text-xs font-medium transition-colors"
                      >
                        {t('details')}
                      </button>
                      {donation.status === 'CLAIMED' && (
                        <button
                          type="button"
                          onClick={() => handleConfirmPickup(taskKey)}
                          disabled={isProcessing}
                          className="px-3.5 py-1.5 rounded-md bg-emerald-cta hover:bg-emerald-cta-hover text-white text-xs font-medium transition-colors"
                        >
                          {isProcessing ? '…' : t('confirmPickup')}
                        </button>
                      )}
                      {donation.status === 'PICKED_UP' && (
                        <button
                          type="button"
                          onClick={() => handleConfirmDelivery(taskKey)}
                          disabled={isProcessing}
                          className="px-3.5 py-1.5 rounded-md bg-emerald-cta hover:bg-emerald-cta-hover text-white text-xs font-medium transition-colors"
                        >
                          {isProcessing ? '…' : t('confirmDelivery')}
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </section>

        {/* Right 5-Col: Vehicle Profile, Karma & Completed Trips */}
        <aside className="lg:col-span-5 flex flex-col gap-4">
          <VehicleProfile user={profile ?? user} onSave={handleSaveVehicle} t={t} />

          {/* Completed Missions */}
          <div className="bg-night-surface border border-night-border rounded-xl p-5 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="font-headline font-semibold text-lg text-night-text">
                {t('completedTrips')}
              </h2>
              <Clock className="w-4 h-4 text-night-muted" />
            </div>
            <CompletedTrips userId={user.id} refreshKey={completedRefreshKey} t={t} />
          </div>

          {/* Karma & Badges Summary */}
          <div className="bg-night-surface border border-night-border rounded-xl p-5 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="font-headline font-semibold text-base text-night-text flex items-center gap-2">
                <Star className="w-4 h-4 text-amber-pill-text" />
                <span>{t('earningKarma')}</span>
              </h2>
              <span className="inline-flex items-center gap-1 text-xs text-emerald-bright tabular-nums">
                <Zap className="w-3.5 h-3.5" />
                {profile?.karmaPoints ?? user.karmaPoints ?? 0} pts
              </span>
            </div>

            <div className="divide-y divide-night-border">
              <div className="py-2 flex items-center justify-between text-xs">
                <span className="text-night-muted">{t('confirmPickup')}</span>
                <span className="text-emerald-pill-text font-medium tabular-nums">+10 pts</span>
              </div>
              <div className="py-2 flex items-center justify-between text-xs">
                <span className="text-night-muted">{t('completeDelivery')}</span>
                <span className="text-emerald-pill-text font-medium tabular-nums">+50 pts</span>
              </div>
            </div>

            {(profile?.badges?.length ?? 0) > 0 && (
              <div className="pt-2 border-t border-night-border flex gap-1.5 flex-wrap">
                {profile!.badges!.map((badge) => (
                  <StatusPill key={badge} tone="emerald" icon={<Award className="w-3 h-3" />}>
                    {badge}
                  </StatusPill>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>

      {selectedDonation && (
        <DetailModal
          donation={selectedDonation}
          processingId={processingId}
          onPickup={handleConfirmPickup}
          onDelivery={handleConfirmDelivery}
          onClose={() => setSelectedDonation(null)}
          t={t}
        />
      )}
    </div>
  );
}
