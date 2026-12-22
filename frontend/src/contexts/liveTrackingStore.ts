import { createContext, useContext } from 'react';
import type { VolunteerDeliveryRecord } from '../services/api';

export type LiveTrackingStatus =
  | 'idle'
  | 'starting'
  | 'active'
  | 'reconnecting'
  | 'error';

export interface LiveCoordinates {
  lat: number;
  lng: number;
}

export interface LiveTrackingContextValue {
  isSharing: boolean;
  trackingStatus: LiveTrackingStatus;
  position: LiveCoordinates | null;
  lastUpdatedAt: string | null;
  error: string | null;
  permissionState: PermissionState | 'unsupported';
  activeDeliveries: VolunteerDeliveryRecord[];
  startSharing: () => Promise<void>;
  stopSharing: (reason?: string) => void;
  refreshActiveDeliveries: () => Promise<VolunteerDeliveryRecord[]>;
}

const DEFAULT_CONTEXT: LiveTrackingContextValue = {
  isSharing: false,
  trackingStatus: 'idle',
  position: null,
  lastUpdatedAt: null,
  error: null,
  permissionState: 'unsupported',
  activeDeliveries: [],
  startSharing: async () => undefined,
  stopSharing: () => undefined,
  refreshActiveDeliveries: async () => [],
};

export const LiveTrackingContext =
  createContext<LiveTrackingContextValue>(DEFAULT_CONTEXT);

export function useLiveTracking(): LiveTrackingContextValue {
  return useContext(LiveTrackingContext);
}
