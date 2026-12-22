import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { getMyDeliveries, type VolunteerDeliveryRecord } from '../services/api';
import { socketService } from '../services/socket';
import { toast } from 'sonner';
import {
  LiveTrackingContext,
  type LiveCoordinates,
  type LiveTrackingContextValue,
  type LiveTrackingStatus,
} from './liveTrackingStore';

const STORAGE_KEY = 'mealbridge_live_tracking_v1';

interface PersistedTrackingState {
  active: boolean;
  userId: string;
  startedAt: string;
}

function getAuthenticatedVolunteer(): {
  id: string;
  role: string;
  token: string;
} | null {
  try {
    const token = localStorage.getItem('token');
    const rawUser = localStorage.getItem('user');
    if (!token || !rawUser) return null;
    const parsed = JSON.parse(rawUser);
    const role = String(parsed?.role || '').toUpperCase();
    const id = parsed?.id ? String(parsed.id) : '';
    if (!id || role !== 'VOLUNTEER') return null;
    return { id, role, token };
  } catch {
    return null;
  }
}

function readPersistedState(userId: string): PersistedTrackingState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedTrackingState;
    if (parsed?.active && parsed?.userId === userId) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function writePersistedState(userId: string): void {
  try {
    const payload: PersistedTrackingState = {
      active: true,
      userId,
      startedAt: new Date().toISOString(),
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage failures
  }
}

function clearPersistedState(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function LiveTrackingProvider({ children }: { children: ReactNode }) {
  const [isSharing, setIsSharing] = useState(false);
  const [trackingStatus, setTrackingStatus] =
    useState<LiveTrackingStatus>('idle');
  const [position, setPosition] = useState<LiveCoordinates | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [permissionState, setPermissionState] = useState<
    PermissionState | 'unsupported'
  >('unsupported');
  const [activeDeliveries, setActiveDeliveries] = useState<
    VolunteerDeliveryRecord[]
  >([]);

  const watchIdRef = useRef<number | null>(null);
  const isSharingRef = useRef(false);
  const activeDeliveriesRef = useRef<VolunteerDeliveryRecord[]>([]);
  const mountedRef = useRef(true);

  useEffect(() => {
    isSharingRef.current = isSharing;
  }, [isSharing]);

  useEffect(() => {
    activeDeliveriesRef.current = activeDeliveries;
  }, [activeDeliveries]);

  const clearWatcherOnly = useCallback(() => {
    if (
      watchIdRef.current !== null &&
      typeof navigator !== 'undefined' &&
      navigator.geolocation
    ) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  }, []);

  const stopSharing = useCallback(
    (reason?: string) => {
      clearWatcherOnly();
      clearPersistedState();
      isSharingRef.current = false;
      if (mountedRef.current) {
        setIsSharing(false);
        setTrackingStatus(reason ? 'error' : 'idle');
        if (reason) {
          setError(reason);
        }
      }
    },
    [clearWatcherOnly],
  );

  const emitLocationForDeliveries = useCallback(
    (lat: number, lng: number, deliveries: VolunteerDeliveryRecord[]) => {
      if (deliveries.length === 0) {
        stopSharing('No active deliveries remaining. Live tracking stopped.');
        return;
      }

      const connected = socketService.isConnected();
      setTrackingStatus(connected ? 'active' : 'reconnecting');

      deliveries.forEach((d) => {
        socketService.emitVolunteerLocation({
          volunteerId: getAuthenticatedVolunteer()?.id || d.volunteerId || '',
          donationId: d.id,
          claimId: d.claimId,
          lat,
          lng,
        });
      });
    },
    [stopSharing],
  );

  const beginWatcher = useCallback(
    (deliveries: VolunteerDeliveryRecord[], userId: string) => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        const msg = 'Geolocation is not supported by your browser.';
        setError(msg);
        setTrackingStatus('error');
        return;
      }

      // Guard against duplicate watchers across re-renders or navigation
      if (watchIdRef.current !== null) {
        return;
      }

      writePersistedState(userId);
      isSharingRef.current = true;
      setIsSharing(true);
      setError(null);
      setTrackingStatus('starting');

      const id = navigator.geolocation.watchPosition(
        (pos) => {
          const auth = getAuthenticatedVolunteer();
          if (!auth) {
            stopSharing();
            return;
          }
          const coords = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
          };
          const nowIso = new Date().toISOString();
          setPosition(coords);
          setLastUpdatedAt(nowIso);
          setError(null);
          emitLocationForDeliveries(
            coords.lat,
            coords.lng,
            activeDeliveriesRef.current.length > 0
              ? activeDeliveriesRef.current
              : deliveries,
          );
        },
        (geoErr) => {
          if (geoErr?.code === 1) {
            stopSharing('Location permission denied.');
            toast.error('Location permission denied', {
              description:
                'Live location sharing stopped because browser location access was denied.',
            });
            return;
          }
          if (geoErr?.code === 2) {
            setError('GPS signal temporarily unavailable. Waiting for fix...');
            setTrackingStatus('reconnecting');
            return;
          }
          if (geoErr?.code === 3) {
            setError('Location request timed out. Retrying...');
            setTrackingStatus('reconnecting');
            return;
          }
          setError(geoErr?.message || 'Unable to acquire live location.');
          setTrackingStatus('error');
        },
        {
          enableHighAccuracy: true,
          maximumAge: 10000,
          timeout: 15000,
        },
      );

      watchIdRef.current = id;
    },
    [emitLocationForDeliveries, stopSharing],
  );

  const refreshActiveDeliveries = useCallback(async (): Promise<
    VolunteerDeliveryRecord[]
  > => {
    const auth = getAuthenticatedVolunteer();
    if (!auth) {
      if (isSharingRef.current) {
        stopSharing();
      }
      setActiveDeliveries([]);
      return [];
    }

    try {
      const list = await getMyDeliveries();
      const active = (Array.isArray(list) ? list : []).filter(
        (d) => d.status === 'CLAIMED' || d.status === 'PICKED_UP',
      );
      if (mountedRef.current) {
        setActiveDeliveries(active);
      }
      activeDeliveriesRef.current = active;

      if (isSharingRef.current && active.length === 0) {
        stopSharing('Active delivery closed or completed. Live tracking stopped.');
        toast.info('Live tracking stopped', {
          description: 'No active assigned deliveries remain.',
        });
      }

      return active;
    } catch {
      return activeDeliveriesRef.current;
    }
  }, [stopSharing]);

  const startSharing = useCallback(async () => {
    const auth = getAuthenticatedVolunteer();
    if (!auth) {
      const msg = 'You must be signed in as a volunteer to share live location.';
      setError(msg);
      toast.error('Live sharing unavailable', { description: msg });
      return;
    }

    const latestDeliveries = await refreshActiveDeliveries();
    if (latestDeliveries.length === 0) {
      const msg =
        'No active deliveries assigned yet. Live sharing requires an active claimed or picked-up mission.';
      setError(msg);
      setTrackingStatus('idle');
      toast.info('No active delivery to broadcast', { description: msg });
      return;
    }

    beginWatcher(latestDeliveries, auth.id);
    toast.success('Live location sharing active', {
      description: 'Your location will stay active while you navigate the dashboard.',
    });
  }, [beginWatcher, refreshActiveDeliveries]);

  // Initial mount: restore persisted tracking if valid + subscribe to lifecycle updates
  useEffect(() => {
    mountedRef.current = true;
    const auth = getAuthenticatedVolunteer();

    if (!auth) {
      clearPersistedState();
      return () => {
        mountedRef.current = false;
      };
    }

    let permStatusObj: PermissionStatus | null = null;
    const handlePermChange = () => {
      if (!permStatusObj) return;
      setPermissionState(permStatusObj.state);
      if (permStatusObj.state === 'denied' && isSharingRef.current) {
        stopSharing('Location permission was revoked.');
        toast.error('Location permission revoked', {
          description: 'Live location sharing has been stopped.',
        });
      }
    };

    const initialize = async () => {
      const active = await refreshActiveDeliveries();
      const persisted = readPersistedState(auth.id);

      let permState: PermissionState | 'unsupported' = 'unsupported';
      if (
        typeof navigator !== 'undefined' &&
        navigator.permissions &&
        typeof navigator.permissions.query === 'function'
      ) {
        try {
          permStatusObj = await navigator.permissions.query({
            name: 'geolocation',
          });
          permState = permStatusObj.state;
          setPermissionState(permState);
          permStatusObj.addEventListener?.('change', handlePermChange);
        } catch {
          permState = 'unsupported';
        }
      }

      if (persisted?.active) {
        if (permState === 'denied') {
          clearPersistedState();
          setError('Location permission denied.');
          setTrackingStatus('error');
        } else if (active.length > 0) {
          beginWatcher(active, auth.id);
        } else {
          clearPersistedState();
        }
      }
    };

    void initialize();

    const unsubAssigned = socketService.onVolunteerAssigned(() => {
      void refreshActiveDeliveries();
    });
    const unsubClaimed = socketService.onDonationClaimed(() => {
      void refreshActiveDeliveries();
    });
    const unsubCancelled = socketService.onDonationCancelled(() => {
      void refreshActiveDeliveries();
    });

    // React cleanly when session clears in same tab or another tab
    const handleStorage = (ev: StorageEvent) => {
      if (ev.key === 'token' || ev.key === 'user') {
        if (!getAuthenticatedVolunteer()) {
          stopSharing();
        }
      }
    };
    window.addEventListener('storage', handleStorage);

    const intervalId = window.setInterval(() => {
      if (isSharingRef.current) {
        if (!getAuthenticatedVolunteer()) {
          stopSharing();
          return;
        }
        setTrackingStatus(
          socketService.isConnected() ? 'active' : 'reconnecting',
        );
        void refreshActiveDeliveries();
      }
    }, 30000);

    return () => {
      mountedRef.current = false;
      unsubAssigned();
      unsubClaimed();
      unsubCancelled();
      window.removeEventListener('storage', handleStorage);
      window.clearInterval(intervalId);
      if (permStatusObj) {
        permStatusObj.removeEventListener?.('change', handlePermChange);
      }
      clearWatcherOnly();
    };
  }, [beginWatcher, clearWatcherOnly, refreshActiveDeliveries, stopSharing]);

  const value = useMemo<LiveTrackingContextValue>(
    () => ({
      isSharing,
      trackingStatus,
      position,
      lastUpdatedAt,
      error,
      permissionState,
      activeDeliveries,
      startSharing,
      stopSharing,
      refreshActiveDeliveries,
    }),
    [
      isSharing,
      trackingStatus,
      position,
      lastUpdatedAt,
      error,
      permissionState,
      activeDeliveries,
      startSharing,
      stopSharing,
      refreshActiveDeliveries,
    ],
  );

  return (
    <LiveTrackingContext.Provider value={value}>
      {children}
    </LiveTrackingContext.Provider>
  );
}
