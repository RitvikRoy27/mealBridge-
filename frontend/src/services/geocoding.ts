export interface GeocodingSuggestion {
  displayName: string;
  lat: number;
  lng: number;
}

const CACHE_STORAGE_KEY = 'mealbridge_geocode_cache_v1';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MIN_REQUEST_INTERVAL_MS = 1100; // Nominatim usage policy: max 1 req/sec

interface CacheEntry<T> {
  value: T;
  timestamp: number;
}

const memoryReverseCache = new Map<string, CacheEntry<string | null>>();
const memoryForwardCache = new Map<string, CacheEntry<GeocodingSuggestion[]>>();
const inFlightRequests = new Map<string, Promise<unknown>>();
let lastNetworkRequestAt = 0;

function readStorageCache(): Record<string, CacheEntry<unknown>> {
  try {
    const raw = localStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeStorageCache(key: string, entry: CacheEntry<unknown>): void {
  try {
    const store = readStorageCache();
    store[key] = entry;
    const keys = Object.keys(store);
    if (keys.length > 100) {
      keys
        .sort((a, b) => (store[a]?.timestamp || 0) - (store[b]?.timestamp || 0))
        .slice(0, keys.length - 100)
        .forEach((oldestKey) => {
          delete store[oldestKey];
        });
    }
    localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore quota or storage unavailability errors
  }
}

function getCachedValue<T>(
  memoryMap: Map<string, CacheEntry<T>>,
  key: string,
): T | undefined {
  const now = Date.now();
  const inMem = memoryMap.get(key);
  if (inMem && now - inMem.timestamp < CACHE_TTL_MS) {
    return inMem.value;
  }

  const stored = readStorageCache()[key] as CacheEntry<T> | undefined;
  if (stored && now - stored.timestamp < CACHE_TTL_MS) {
    memoryMap.set(key, stored);
    return stored.value;
  }

  return undefined;
}

function setCachedValue<T>(
  memoryMap: Map<string, CacheEntry<T>>,
  key: string,
  value: T,
): void {
  const entry: CacheEntry<T> = { value, timestamp: Date.now() };
  memoryMap.set(key, entry);
  writeStorageCache(key, entry);
}

async function waitForNominatimSlot(): Promise<void> {
  const elapsed = Date.now() - lastNetworkRequestAt;
  if (elapsed < MIN_REQUEST_INTERVAL_MS) {
    await new Promise((resolve) =>
      setTimeout(resolve, MIN_REQUEST_INTERVAL_MS - elapsed),
    );
  }
  lastNetworkRequestAt = Date.now();
}

export function hasValidCoordinates(
  lat?: number | null,
  lng?: number | null,
): boolean {
  if (lat === null || lat === undefined || lng === null || lng === undefined) {
    return false;
  }
  const numLat = Number(lat);
  const numLng = Number(lng);
  if (!Number.isFinite(numLat) || !Number.isFinite(numLng)) {
    return false;
  }
  if (Math.abs(numLat) > 90 || Math.abs(numLng) > 180) {
    return false;
  }
  return !(numLat === 0 && numLng === 0);
}

export function formatCoordinates(
  lat?: number | null,
  lng?: number | null,
): string | null {
  if (!hasValidCoordinates(lat, lng)) {
    return null;
  }
  return `${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}`;
}

export function isMeaningfulAddress(address?: string | null): boolean {
  if (!address) return false;
  const trimmed = address.trim().toLowerCase();
  return (
    trimmed.length > 0 &&
    trimmed !== 'unknown location' &&
    trimmed !== 'pickup location not provided' &&
    trimmed !== 'location not specified'
  );
}

export function buildOsmPinUrl(lat: number, lng: number): string {
  return `https://www.openstreetmap.org/?mlat=${encodeURIComponent(String(lat))}&mlon=${encodeURIComponent(String(lng))}#map=16/${lat}/${lng}`;
}

export function buildGoogleMapsDirectionsUrl(
  lat?: number | null,
  lng?: number | null,
  address?: string | null,
): string | null {
  if (hasValidCoordinates(lat, lng)) {
    return `https://www.google.com/maps/dir/?api=1&destination=${Number(lat)},${Number(lng)}`;
  }
  if (isMeaningfulAddress(address)) {
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address!.trim())}`;
  }
  return null;
}

function formatNominatimAddress(data: {
  display_name?: string;
  address?: Record<string, string>;
}): string | null {
  const addr = data?.address;
  if (addr) {
    const parts = [
      addr.road || addr.pedestrian || addr.neighbourhood || addr.suburb,
      addr.city_district || addr.suburb || addr.town || addr.city,
      addr.state,
      addr.postcode,
    ].filter((part, idx, arr) => Boolean(part) && arr.indexOf(part) === idx);

    if (parts.length >= 2) {
      return parts.join(', ');
    }
  }
  return data?.display_name ? String(data.display_name) : null;
}

export async function reverseGeocode(
  lat: number,
  lng: number,
): Promise<string | null> {
  if (!hasValidCoordinates(lat, lng)) {
    return null;
  }

  const key = `rev:${Number(lat).toFixed(4)},${Number(lng).toFixed(4)}`;
  const cached = getCachedValue(memoryReverseCache, key);
  if (cached !== undefined) {
    return cached;
  }

  const existing = inFlightRequests.get(key) as Promise<string | null> | undefined;
  if (existing) {
    return existing;
  }

  const promise = (async () => {
    try {
      await waitForNominatimSlot();
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lng))}&addressdetails=1`;
      const res = await fetch(url, {
        headers: {
          Accept: 'application/json',
        },
      });
      if (!res.ok) {
        return null;
      }
      const data = await res.json();
      const formatted = formatNominatimAddress(data);
      if (formatted) {
        setCachedValue(memoryReverseCache, key, formatted);
      }
      return formatted;
    } catch {
      return null;
    } finally {
      inFlightRequests.delete(key);
    }
  })();

  inFlightRequests.set(key, promise);
  return promise;
}

export async function searchAddress(
  query: string,
): Promise<GeocodingSuggestion[]> {
  const normalized = query.trim();
  if (normalized.length < 3) {
    return [];
  }

  const key = `fwd:${normalized.toLowerCase()}`;
  const cached = getCachedValue(memoryForwardCache, key);
  if (cached !== undefined) {
    return cached;
  }

  const existing = inFlightRequests.get(key) as
    | Promise<GeocodingSuggestion[]>
    | undefined;
  if (existing) {
    return existing;
  }

  const promise = (async () => {
    try {
      await waitForNominatimSlot();
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(normalized)}&addressdetails=1&limit=5`;
      const res = await fetch(url, {
        headers: {
          Accept: 'application/json',
        },
      });
      if (!res.ok) {
        return [];
      }
      const data = await res.json();
      if (!Array.isArray(data)) {
        return [];
      }

      const suggestions: GeocodingSuggestion[] = data
        .map((item: { display_name?: string; lat?: string; lon?: string }) => ({
          displayName: String(item.display_name || ''),
          lat: Number(item.lat),
          lng: Number(item.lon),
        }))
        .filter(
          (item) =>
            item.displayName.length > 0 &&
            hasValidCoordinates(item.lat, item.lng),
        );

      if (suggestions.length > 0) {
        setCachedValue(memoryForwardCache, key, suggestions);
      }
      return suggestions;
    } catch {
      return [];
    } finally {
      inFlightRequests.delete(key);
    }
  })();

  inFlightRequests.set(key, promise);
  return promise;
}

export async function forwardGeocode(
  address: string,
): Promise<GeocodingSuggestion | null> {
  const results = await searchAddress(address);
  return results[0] || null;
}

export function clearGeocodingCache(): void {
  memoryReverseCache.clear();
  memoryForwardCache.clear();
  inFlightRequests.clear();
  try {
    localStorage.removeItem(CACHE_STORAGE_KEY);
  } catch {
    // ignore
  }
}
