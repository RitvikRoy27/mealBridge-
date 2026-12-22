import { useEffect, useState } from 'react';
import { ExternalLink, MapPin } from 'lucide-react';
import {
  buildOsmPinUrl,
  formatCoordinates,
  hasValidCoordinates,
  isMeaningfulAddress,
  reverseGeocode,
} from '../../services/geocoding';

interface PickupLocationDisplayProps {
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  emptyLabel?: string;
  showMapLink?: boolean;
  showIcon?: boolean;
  className?: string;
}

export function PickupLocationDisplay({
  address,
  latitude,
  longitude,
  emptyLabel = 'Pickup location not provided',
  showMapLink = true,
  showIcon = true,
  className = '',
}: PickupLocationDisplayProps) {
  const hasStoredAddress = isMeaningfulAddress(address);
  const hasCoords = hasValidCoordinates(latitude, longitude);
  const coordKey = hasCoords
    ? `${Number(latitude).toFixed(4)},${Number(longitude).toFixed(4)}`
    : '';
  const [resolvedEntry, setResolvedEntry] = useState<{
    key: string;
    address: string;
  } | null>(null);

  useEffect(() => {
    if (hasStoredAddress || !hasCoords || !coordKey) {
      return;
    }

    let active = true;
    void reverseGeocode(Number(latitude), Number(longitude)).then((result) => {
      if (active && result) {
        setResolvedEntry({ key: coordKey, address: result });
      }
    });

    return () => {
      active = false;
    };
  }, [coordKey, hasCoords, hasStoredAddress, latitude, longitude]);

  const resolvedAddress =
    !hasStoredAddress && resolvedEntry?.key === coordKey
      ? resolvedEntry.address
      : null;

  const coordText = hasCoords ? formatCoordinates(latitude, longitude) : null;
  const displayText = hasStoredAddress
    ? address!.trim()
    : resolvedAddress || (coordText ? `Coordinates: ${coordText}` : emptyLabel);

  return (
    <span className={`inline-flex items-center gap-1.5 flex-wrap ${className}`}>
      {showIcon && <MapPin className="w-3.5 h-3.5 text-emerald-bright shrink-0" />}
      <span>{displayText}</span>
      {showMapLink && hasCoords && (
        <a
          href={buildOsmPinUrl(Number(latitude), Number(longitude))}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs text-emerald-bright hover:underline font-medium shrink-0"
        >
          <span>View on Map</span>
          <ExternalLink className="w-3 h-3" />
        </a>
      )}
    </span>
  );
}
