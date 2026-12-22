import { useEffect } from 'react';
import { Navigation2, Radio, Power, Clock, MapPin, AlertCircle } from 'lucide-react';
import { useLiveTracking } from '../../contexts/liveTrackingStore';
import { StatusPill } from '../../components/mealbridge/StatusPill';

export default function VolunteerTracking() {
  const {
    isSharing,
    trackingStatus,
    position,
    lastUpdatedAt,
    error,
    activeDeliveries,
    startSharing,
    stopSharing,
    refreshActiveDeliveries,
  } = useLiveTracking();

  useEffect(() => {
    void refreshActiveDeliveries();
  }, [refreshActiveDeliveries]);

  const statusLabel =
    trackingStatus === 'active'
      ? 'Live Broadcasting'
      : trackingStatus === 'starting'
        ? 'Acquiring GPS...'
        : trackingStatus === 'reconnecting'
          ? 'Reconnecting GPS / Socket'
          : trackingStatus === 'error'
            ? 'Stopped / Attention Needed'
            : 'Standby';

  const statusTone =
    trackingStatus === 'active'
      ? 'emerald'
      : trackingStatus === 'starting' || trackingStatus === 'reconnecting'
        ? 'amber'
        : trackingStatus === 'error'
          ? 'danger'
          : 'neutral';

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <div className="mb-6">
        <h1 className="font-headline text-2xl font-bold text-night-text flex items-center gap-2">
          <Navigation2 className="w-6 h-6 text-emerald-bright" />
          <span>Live Location Sharing</span>
        </h1>
        <p className="text-night-muted mt-1 text-sm">
          Broadcast your GPS coordinates to donors and receiving NGOs across Missions, Navigation,
          and all dashboard tabs until you explicitly stop or finish all active deliveries.
        </p>
      </div>

      {/* Control Panel */}
      <div
        className={`rounded-xl border p-6 mb-6 transition-all ${
          isSharing
            ? 'bg-emerald-pill-bg/25 border-emerald-bright/40'
            : 'bg-night-surface border-night-border'
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-center gap-4">
            <div
              className={`w-12 h-12 rounded-xl flex items-center justify-center ${
                isSharing
                  ? 'bg-emerald-pill-bg text-emerald-bright animate-pulse'
                  : 'bg-night-surface-high text-night-muted'
              }`}
            >
              <Radio className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-semibold text-night-text">
                  {isSharing ? 'Live Sharing Active' : 'Location Sharing Inactive'}
                </span>
                <StatusPill tone={statusTone}>{statusLabel}</StatusPill>
              </div>
              <p className="text-sm text-night-muted mt-0.5 tabular-nums">
                {position
                  ? `Coords: ${position.lat.toFixed(5)}, ${position.lng.toFixed(5)}`
                  : isSharing
                    ? 'Waiting for first GPS fix...'
                    : `${activeDeliveries.length} active assignment(s) ready for tracking`}
              </p>
              {lastUpdatedAt && (
                <p className="text-xs text-emerald-pill-text mt-1 flex items-center gap-1 tabular-nums">
                  <Clock className="w-3 h-3" />
                  <span>Last updated: {new Date(lastUpdatedAt).toLocaleTimeString()}</span>
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={isSharing ? () => stopSharing() : () => void startSharing()}
            className={`flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg font-medium transition-all ${
              isSharing
                ? 'bg-red-950/60 hover:bg-red-950/80 border border-red-800/60 text-red-200'
                : 'bg-emerald-cta hover:bg-emerald-cta-hover text-white'
            }`}
          >
            <Power className="w-4 h-4" />
            <span>{isSharing ? 'Stop Sharing' : 'Start Sharing'}</span>
          </button>
        </div>

        {error && (
          <div className="mt-4 p-3 rounded-lg bg-red-950/40 border border-red-800/50 text-sm text-red-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* Live Map Preview */}
      {position && (
        <div className="bg-night-surface border border-night-border rounded-xl overflow-hidden mb-6">
          <div className="px-4 py-3 border-b border-night-border flex items-center justify-between text-xs text-night-muted">
            <span className="flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-emerald-bright" />
              Current Broadcast Position
            </span>
            <span className="font-mono tabular-nums">
              {position.lat.toFixed(5)}, {position.lng.toFixed(5)}
            </span>
          </div>
          <iframe
            title="Live Map"
            width="100%"
            height="300"
            className="border-0"
            src={`https://www.openstreetmap.org/export/embed.html?bbox=${position.lng - 0.01},${position.lat - 0.01},${position.lng + 0.01},${position.lat + 0.01}&layer=mapnik&marker=${position.lat},${position.lng}`}
          />
        </div>
      )}

      {/* Active Assigned Claims Being Tracked */}
      <div className="bg-night-surface border border-night-border rounded-xl p-5">
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className="text-sm font-semibold text-night-muted uppercase tracking-wider">
            Active Assigned Deliveries ({activeDeliveries.length})
          </h2>
          {isSharing && activeDeliveries.length > 0 && (
            <span className="text-xs text-emerald-bright">
              Persists across tab navigation
            </span>
          )}
        </div>

        {activeDeliveries.length === 0 ? (
          <p className="text-sm text-night-muted">
            No active assigned pickups or deliveries. Claim assignments appear here automatically.
          </p>
        ) : (
          <div className="space-y-2.5">
            {activeDeliveries.map((d) => (
              <div
                key={d.claimId || d.id}
                className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-night-surface-high border border-night-border"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-sm font-medium text-night-text">{d.name}</p>
                    <span className="text-xs text-night-muted font-mono tabular-nums">
                      Donation ID: {d.id.slice(0, 8)}
                    </span>
                    {d.claimId && (
                      <span className="text-xs text-night-muted font-mono tabular-nums">
                        Claim ID: {d.claimId.slice(0, 8)}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-night-muted mt-0.5">
                    {d.donorName}
                    {d.ngo?.organizationName || d.ngo?.name
                      ? ` -> ${d.ngo.organizationName || d.ngo.name}`
                      : ''}
                    {` · ${d.quantity} ${d.unit}`}
                  </p>
                </div>
                <StatusPill tone={d.status === 'PICKED_UP' ? 'emerald' : 'amber'}>
                  {d.status === 'PICKED_UP' ? 'In Transit' : 'Awaiting Pickup'}
                </StatusPill>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
