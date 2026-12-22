import { useCallback, useEffect, useState } from 'react';
import {
  Navigation,
  ExternalLink,
  Package,
  Truck,
  Radio,
  RefreshCw,
} from 'lucide-react';
import { getMyDeliveries, type VolunteerDeliveryRecord } from '../../services/api';
import { socketService } from '../../services/socket';
import { buildGoogleMapsDirectionsUrl } from '../../services/geocoding';
import { PickupLocationDisplay } from '../../components/mealbridge/PickupLocationDisplay';
import { StatusPill } from '../../components/mealbridge/StatusPill';
import { LoadingState, ErrorState } from '../../components/mealbridge/WorkspaceState';
import { useLiveTracking } from '../../contexts/liveTrackingStore';

export default function NavigationAssist() {
  const [deliveries, setDeliveries] = useState<VolunteerDeliveryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { isSharing, lastUpdatedAt } = useLiveTracking();

  const loadDeliveries = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const assigned = await getMyDeliveries();
      const activeOnly = (Array.isArray(assigned) ? assigned : []).filter(
        (d) => d.status === 'CLAIMED' || d.status === 'PICKED_UP',
      );
      setDeliveries(activeOnly);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } }; message?: string })
          ?.response?.data?.message ||
        (err as { message?: string })?.message ||
        'Failed to load active deliveries.';
      setError(msg);
      setDeliveries([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(() => loadDeliveries());
    const unsubAssigned = socketService.onVolunteerAssigned(() => {
      void loadDeliveries();
    });
    const unsubClaimed = socketService.onDonationClaimed(() => {
      void loadDeliveries();
    });
    const unsubCancelled = socketService.onDonationCancelled(() => {
      void loadDeliveries();
    });
    return () => {
      unsubAssigned();
      unsubClaimed();
      unsubCancelled();
    };
  }, [loadDeliveries]);

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-headline text-2xl font-bold text-night-text flex items-center gap-2">
            <Navigation className="w-6 h-6 text-emerald-bright" />
            <span>Navigation Assist</span>
          </h1>
          <p className="text-night-muted mt-1 text-sm">
            Turn-by-turn routing from donor pickup to the receiving NGO drop-off destination.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {isSharing && (
            <StatusPill tone="emerald" icon={<Radio className="w-3 h-3 animate-pulse" />}>
              Live Tracking{lastUpdatedAt ? ` · ${new Date(lastUpdatedAt).toLocaleTimeString()}` : ''}
            </StatusPill>
          )}
          <button
            type="button"
            onClick={() => void loadDeliveries()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-night-border bg-night-surface hover:bg-night-surface-high text-xs font-medium text-night-text transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5 text-emerald-bright" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {loading ? (
        <LoadingState message="Loading active delivery routes..." />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void loadDeliveries()} />
      ) : deliveries.length === 0 ? (
        <div className="text-center py-14 bg-night-surface rounded-xl border border-night-border">
          <Truck className="w-12 h-12 mx-auto text-night-muted mb-3 opacity-60" />
          <p className="text-night-text font-medium">No active pickups or deliveries</p>
          <p className="text-sm text-night-muted mt-1">
            When you have assigned missions, pickup and delivery routes will appear here automatically.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {deliveries.map((d) => {
            const isPickedUp = d.status === 'PICKED_UP';
            const destLat = isPickedUp ? d.ngo?.latitude : d.latitude;
            const destLng = isPickedUp ? d.ngo?.longitude : d.longitude;
            const destAddress = isPickedUp
              ? d.ngo?.address
              : d.address || d.location?.address || d.donor?.address;
            const mapsUrl = buildGoogleMapsDirectionsUrl(destLat, destLng, destAddress);

            return (
              <div
                key={d.claimId || d.id}
                className="bg-night-surface border border-night-border rounded-xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
              >
                <div className="space-y-2 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <StatusPill tone={isPickedUp ? 'emerald' : 'amber'}>
                      {isPickedUp ? 'In Transit' : 'Awaiting Pickup'}
                    </StatusPill>
                    <span className="font-semibold text-night-text">{d.name}</span>
                    <span className="text-xs text-emerald-bright font-medium tabular-nums">
                      ({d.quantity} {d.unit})
                    </span>
                  </div>

                  <div className="flex items-center gap-3 flex-wrap text-xs text-night-muted font-mono tabular-nums">
                    <span>Donation ID: {d.id.slice(0, 8)}</span>
                    {d.claimId && <span>Claim ID: {d.claimId.slice(0, 8)}</span>}
                  </div>

                  <div className="text-sm text-night-text flex items-start gap-2">
                    <Package className="w-4 h-4 text-emerald-bright mt-0.5 shrink-0" />
                    <div className="min-w-0 space-y-1">
                      <p className="text-xs uppercase tracking-wider text-night-muted font-semibold">
                        {isPickedUp
                          ? `Drop-off Destination · ${d.ngo?.organizationName || d.ngo?.name || 'Receiving NGO'}`
                          : `Pickup Location · ${d.donorName}`}
                      </p>
                      <PickupLocationDisplay
                        address={destAddress}
                        latitude={destLat}
                        longitude={destLng}
                        emptyLabel={
                          isPickedUp
                            ? 'Receiving NGO location not provided'
                            : 'Pickup location not provided'
                        }
                        showIcon={false}
                        className="text-sm text-night-text"
                      />
                    </div>
                  </div>
                </div>

                {mapsUrl ? (
                  <a
                    href={mapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-cta hover:bg-emerald-cta-hover text-white rounded-lg text-sm font-medium shrink-0 transition-colors"
                  >
                    <ExternalLink className="w-4 h-4" />
                    <span>{isPickedUp ? 'Navigate to NGO' : 'Navigate to Pickup'}</span>
                  </a>
                ) : (
                  <span className="text-xs text-night-muted px-3 py-2 rounded-lg border border-night-border bg-night-surface-high shrink-0">
                    Coordinates / address unavailable
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
