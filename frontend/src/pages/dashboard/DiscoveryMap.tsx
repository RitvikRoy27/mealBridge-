import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { MapContainer, TileLayer, Marker, Popup } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { getDonations, claimDonation, updateDonationStatus, type Donation } from '../../services/api'
import { socketService } from '../../services/socket'
import { Clock, Shield, AlertTriangle, X, Image as ImageIcon, MapPin, CheckCircle2, ChevronLeft, ChevronRight } from 'lucide-react'
import { toast } from 'sonner'
import { PickupLocationDisplay } from '../../components/mealbridge/PickupLocationDisplay'

// Fix for default marker icons
// eslint-disable-next-line @typescript-eslint/no-explicit-any
delete (L.Icon.Default.prototype as any)._getIconUrl
L.Icon.Default.mergeOptions({
    iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon-2x.png',
    iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon.png',
    shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-shadow.png',
})

const createIcon = (color: string) => new L.DivIcon({
    className: 'custom-marker',
    html: `<div style="width:14px;height:14px;background:${color};border-radius:50%;border:2px solid white;box-shadow:0 2px 6px rgba(0,0,0,0.3);"></div>`,
    iconSize: [14, 14],
    iconAnchor: [7, 7],
    popupAnchor: [0, -10],
})

const activeIcon = createIcon('#10b981')
const claimedIcon = createIcon('#f59e0b')
const urgentIcon = createIcon('#ef4444')

export default function DiscoveryMap() {
    const { t } = useTranslation()
    const [filter, setFilter] = useState<'all' | 'AVAILABLE' | 'CLAIMED'>('all')
    const [donations, setDonations] = useState<Donation[]>([])
    const [loading, setLoading] = useState(true)
    const [claiming, setClaiming] = useState<string | null>(null)
    const [claimQty, setClaimQty] = useState<string>('')
    const [processingId, setProcessingId] = useState<string | null>(null)
    const [selectedDonation, setSelectedDonation] = useState<Donation | null>(null) // 🔍 State for Modal
    const [currentImageIndex, setCurrentImageIndex] = useState(0)

    const user = JSON.parse(localStorage.getItem('user') || '{}')
    const userRole = (user.role || 'donor').toLowerCase()
    const isVerified = user.isVerified === true
    const canClaim = userRole === 'ngo' && isVerified

    const loadDonations = async () => {
        setLoading(true)
        try {
            const data = await getDonations()
            const nowMs = Date.now()
            setDonations(
                data.filter(
                    (d) =>
                        d.status !== 'EXPIRED' &&
                        (!d.expiryTime || new Date(d.expiryTime).getTime() >= nowMs),
                ),
            )
        } finally {
            setLoading(false)
        }
    }

    useEffect(() => {
        void Promise.resolve().then(() => loadDonations())

        // Listen for new donations (socket is managed by DashboardLayout)
        const unsubscribeCreated = socketService.onDonationCreated((data) => {
            toast.success(`🍕 ${t('newFoodAlert')}: ${data.foodType}!`, {
                description: `${data.name} - ${data.location.address}`,
                duration: 5000,
            })
            void loadDonations()
        })

        // Listen for claimed donations
        const unsubscribeClaimed = socketService.onDonationClaimed(() => {
            void loadDonations()
        })

        return () => {
            unsubscribeCreated()
            unsubscribeClaimed()
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    const handleClaim = async (donationId: string) => {
        if (!canClaim) return

        const target = donations.find(d => d.id === donationId);
        const donationName = target?.name || 'Donation';
        const remainingQty = target?.remainingQuantity ?? Math.max(0, Number(target?.quantity || 0) - Number(target?.claimedQuantity || 0));
        const requestedQty = claimQty ? Number(claimQty) : remainingQty;
        if (!Number.isFinite(requestedQty) || requestedQty <= 0 || (remainingQty > 0 && requestedQty > remainingQty)) {
            toast.error('Unable to claim', { description: `Enter a quantity between 0.01 and ${remainingQty}` });
            return;
        }
        setClaiming(donationId)
        try {
            await claimDonation(donationId, { quantity: requestedQty })
            toast.success(`✅ ${t('foodClaimedAlert')}`, {
                description: `Claimed ${requestedQty} ${target?.unit || ''} of ${donationName}`,
                duration: 3000,
            })
            setClaimQty('')
            await loadDonations()
            setSelectedDonation(null) // Close modal on success
            setCurrentImageIndex(0)
        } catch (err: unknown) {
            const error = err as { response?: { data?: { message?: string } }, message?: string };
            const msg =
                error?.response?.data?.message ||
                error?.message ||
                'Failed to claim donation'
            toast.error('Unable to claim', { description: msg })
        } finally {
            setClaiming(null)
        }
    }

    const handleConfirmPickup = async (donationId: string) => {
        if (processingId) return
        setProcessingId(donationId)
        try {
            await updateDonationStatus(donationId, 'PICKED_UP')
            toast.success(t('pickupConfirmed'))
            await loadDonations()
            setSelectedDonation(null)
            setCurrentImageIndex(0)
        } catch (err: unknown) {
            const error = err as { response?: { data?: { message?: string } }, message?: string };
            toast.error(error?.response?.data?.message || error.message || 'Failed to confirm pickup')
        } finally {
            setProcessingId(null)
        }
    }

    const handleConfirmDelivery = async (donationId: string) => {
        if (processingId) return
        setProcessingId(donationId)
        try {
            await updateDonationStatus(donationId, 'DELIVERED')
            toast.success(t('deliveryConfirmed'))
            await loadDonations()
            setSelectedDonation(null)
            setCurrentImageIndex(0)
        } catch (err: unknown) {
            const error = err as { response?: { data?: { message?: string } }, message?: string };
            toast.error(error?.response?.data?.message || error.message || 'Failed to confirm delivery')
        } finally {
            setProcessingId(null)
        }
    }

    // Filter out expired donations from the map
    const nonExpired = donations.filter(d => d.status !== 'EXPIRED')
    const filtered = filter === 'all'
        ? nonExpired
        : filter === 'AVAILABLE'
            ? nonExpired.filter(d =>
                d.status === 'AVAILABLE' ||
                d.status === 'PARTIALLY_CLAIMED' ||
                (d.status === 'PARTIALLY_DELIVERED' && Number(d.remainingQuantity ?? 0) > 0)
              )
            : nonExpired.filter(d =>
                d.status === 'CLAIMED' ||
                d.status === 'PARTIALLY_CLAIMED' ||
                d.status === 'FULLY_CLAIMED'
              )

    const getTimeRemaining = (expiryTime: Date) => {
        const now = new Date()
        const remaining = new Date(expiryTime).getTime() - now.getTime()
        if (remaining <= 0) return { text: 'Expired', urgent: true, expired: true }
        const hours = Math.floor(remaining / (1000 * 60 * 60))
        const minutes = Math.floor((remaining % (1000 * 60 * 60)) / (1000 * 60))

        if (hours < 1) return { text: `${minutes}m`, urgent: true, expired: false }
        if (hours < 3) return { text: `${hours}h ${minutes}m`, urgent: true, expired: false }
        return { text: `${hours}h`, urgent: false, expired: false }
    }

    const getMarkerIcon = (donation: Donation) => {
        if (donation.status === 'DELIVERED') return urgentIcon
        if (donation.status === 'CLAIMED' || donation.status === 'PICKED_UP') return claimedIcon
        if (donation.status === 'AVAILABLE') {
            const timeRemaining = getTimeRemaining(donation.expiryTime)
            if (timeRemaining.urgent) return urgentIcon
        }
        return activeIcon
    }

    return (
        <div className="h-[calc(100vh-7.5rem)] flex flex-col rounded-xl overflow-hidden border border-night-border relative">
            {/* Header */}
            <div className="p-4 border-b border-gray-200 dark:border-slate-800 bg-gray-50 dark:bg-slate-950">
                <div className="flex items-center justify-between mb-3">
                    <h1 className="text-lg font-semibold text-gray-900 dark:text-white">{t('discoveryMapTitle')}</h1>
                    <div className="flex gap-2">
                        {(['all', 'AVAILABLE', 'CLAIMED'] as const).map((f) => (
                            <button
                                key={f}
                                onClick={() => setFilter(f)}
                                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors capitalize ${filter === f
                                        ? 'bg-emerald-500 text-white'
                                        : 'bg-gray-100 dark:bg-slate-800 text-gray-500 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white'
                                    }`}
                            >
                                {f === 'AVAILABLE' ? t('available') : f === 'CLAIMED' ? t('claimed') : t('all')}
                            </button>
                        ))}
                    </div>
                </div>
            </div>

            {/* Map */}
            <div className="flex-1 relative z-0">
                {loading ? (
                    <div className="absolute inset-0 flex items-center justify-center bg-gray-50 dark:bg-slate-950">
                        <p className="text-gray-500 dark:text-slate-500">{t('loadingDonations')}</p>
                    </div>
                ) : (
                    <MapContainer
                        center={[28.6139, 77.2090]}
                        zoom={13}
                        style={{ height: '100%', width: '100%' }}
                    >
                        <TileLayer
                            attribution='&copy; OpenStreetMap'
                            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                        />

                        {filtered.map((donation) => (
                            <Marker
                                key={donation.id}
                                position={[donation.location.lat, donation.location.lng]}
                                icon={getMarkerIcon(donation)}
                            >
                                <Popup>
                                    <div className="p-2 min-w-[200px]">
                                        <div className="mb-2">
                                            <p className="font-semibold text-gray-900 dark:text-white mb-0.5">{donation.name}</p>
                                            <p className="text-xs text-gray-500 dark:text-slate-400">{donation.quantity} {donation.unit} • {donation.foodType}</p>
                                        </div>

                                        {/* Status Badge */}
                                        <div className="mb-3 flex items-center gap-2">
                                            <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-medium capitalize ${donation.status === 'AVAILABLE'
                                                    ? 'bg-emerald-500/20 text-emerald-400'
                                                    : 'bg-amber-500/20 text-amber-400'
                                                }`}>
                                                {donation.status === 'AVAILABLE' ? t('available') : donation.status.toLowerCase()}
                                            </span>
                                            {donation.status === 'AVAILABLE' && (
                                                <span className={`text-[10px] font-medium ${getTimeRemaining(donation.expiryTime).urgent ? 'text-red-400' : 'text-emerald-400'
                                                    }`}>
                                                    {getTimeRemaining(donation.expiryTime).text} {t('left')}
                                                </span>
                                            )}
                                        </div>

                                        {/* View Details Button - Triggers Modal */}
                                        <button
                                            onClick={() => setSelectedDonation(donation)}
                                            className="w-full py-1.5 bg-gray-100 dark:bg-slate-800 hover:bg-gray-200 dark:hover:bg-gray-200 dark:bg-slate-700 text-gray-800 dark:text-slate-200 text-xs rounded font-medium transition-colors border border-gray-300 dark:border-slate-700"
                                        >
                                            {t('viewDetailsImage')}
                                        </button>
                                    </div>
                                </Popup>
                            </Marker>
                        ))}
                    </MapContainer>
                )}
            </div>

            {/* 🔍 DETAIL MODAL */}
            {selectedDonation && (
                <div className="fixed inset-0 z-[2000] flex items-center justify-center p-4 bg-black/30 dark:bg-slate-950/80 backdrop-blur-sm">
                    <div className="bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 rounded-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-2xl flex flex-col md:flex-row">

                        {/* LEFT: Image Section */}
                        <div className="w-full md:w-1/2 bg-gray-50 dark:bg-slate-950 h-64 md:h-auto relative group">
                            {selectedDonation.imageUrls && selectedDonation.imageUrls.length > 0 ? (
                                <>
                                    <img
                                        src={selectedDonation.imageUrls[currentImageIndex]}
                                        alt={selectedDonation.name}
                                        className="w-full h-full object-cover"
                                    />
                                    {/* Image Counter */}
                                    <div className="absolute bottom-4 right-4 bg-black/60 text-white text-xs px-3 py-1 rounded-full">
                                        {currentImageIndex + 1} / {selectedDonation.imageUrls.length}
                                    </div>
                                    {/* Navigation Buttons */}
                                    {selectedDonation.imageUrls.length > 1 && (
                                        <>
                                            <button
                                                onClick={() => setCurrentImageIndex((prev) => (prev - 1 + selectedDonation.imageUrls.length) % selectedDonation.imageUrls.length)}
                                                className="absolute left-4 top-1/2 transform -translate-y-1/2 bg-black/50 hover:bg-black/70 text-white p-2 rounded-full opacity-0 group-hover:opacity-100 transition-opacity"
                                            >
                                                <ChevronLeft className="w-5 h-5" />
                                            </button>
                                            <button
                                                onClick={() => setCurrentImageIndex((prev) => (prev + 1) % selectedDonation.imageUrls.length)}
                                                className="absolute right-4 top-1/2 transform -translate-y-1/2 bg-black/50 hover:bg-black/70 text-white p-2 rounded-full opacity-0 group-hover:opacity-100 transition-opacity"
                                            >
                                                <ChevronRight className="w-5 h-5" />
                                            </button>
                                        </>
                                    )}
                                </>
                            ) : (
                                <div className="w-full h-full flex flex-col items-center justify-center text-gray-400 dark:text-slate-600">
                                    <ImageIcon className="w-12 h-12 mb-2 opacity-50" />
                                    <span className="text-sm">{t('noImageUploaded')}</span>
                                </div>
                            )}

                            {/* Urgent Badge Overlay */}
                            {selectedDonation.status === 'AVAILABLE' && getTimeRemaining(selectedDonation.expiryTime).urgent && (
                                <div className="absolute top-4 left-4 bg-red-500 text-white text-xs px-2 py-1 rounded-md font-medium flex items-center gap-1 shadow-lg">
                                    <AlertTriangle className="w-3 h-3" />
                                    {t('urgentExpiringSoon')}
                                </div>
                            )}
                        </div>

                        {/* RIGHT: Details Section */}
                        <div className="w-full md:w-1/2 p-6 flex flex-col">
                            <div className="flex justify-between items-start mb-4">
                                <div>
                                    <h2 className="text-xl font-bold text-gray-900 dark:text-white mb-1">{selectedDonation.name}</h2>
                                    <p className="text-emerald-400 font-medium">{selectedDonation.quantity} {selectedDonation.unit} • {selectedDonation.foodType}</p>
                                </div>
                                <button onClick={() => { setSelectedDonation(null); setCurrentImageIndex(0); }} className="p-1 hover:bg-gray-100 dark:hover:bg-gray-100 dark:bg-slate-800 rounded-full text-gray-500 dark:text-slate-400 transition-colors">
                                    <X className="w-5 h-5" />
                                </button>
                            </div>

                            <div className="space-y-4 flex-1">
                                {/* Donor Info */}
                                <div className="p-3 bg-gray-100/80 dark:bg-slate-800/50 rounded-lg border border-gray-200 dark:border-slate-800">
                                    <p className="text-xs text-gray-500 dark:text-slate-400 uppercase tracking-wider mb-1">{t('donor')}</p>
                                    <div className="flex justify-between items-center">
                                        <span className="text-gray-900 dark:text-white font-medium">{selectedDonation.donorName}</span>
                                        <div className="flex items-center gap-1.5 bg-emerald-500/10 px-2 py-0.5 rounded text-emerald-400 text-xs">
                                            <Shield className="w-3 h-3" />
                                            <span>Trust: {selectedDonation.donorTrustScore.toFixed(1)}</span>
                                        </div>
                                    </div>
                                </div>

                                {/* Description */}
                                {selectedDonation.description && (
                                    <div>
                                        <p className="text-xs text-gray-500 dark:text-slate-400 mb-1">{t('description')}</p>
                                        <p className="text-sm text-gray-700 dark:text-slate-300 leading-relaxed">{selectedDonation.description}</p>
                                    </div>
                                )}

                                {/* Hygiene */}
                                <div>
                                    <p className="text-xs text-gray-500 dark:text-slate-400 mb-2">{t('safetyCheck')}</p>
                                    <div className="flex gap-2">
                                        {selectedDonation.hygiene.keptCovered ? (
                                            <span className="flex items-center gap-1 text-xs bg-emerald-500/10 text-emerald-400 px-2 py-1 rounded border border-emerald-500/20">
                                                <CheckCircle2 className="w-3 h-3" /> {t('keptCovered')}
                                            </span>
                                        ) : (
                                            <span className="flex items-center gap-1 text-xs bg-red-500/10 text-red-400 px-2 py-1 rounded border border-red-500/20">
                                                <X className="w-3 h-3" /> {t('notCovered')}
                                            </span>
                                        )}
                                        {selectedDonation.hygiene.containerClean ? (
                                            <span className="flex items-center gap-1 text-xs bg-emerald-500/10 text-emerald-400 px-2 py-1 rounded border border-emerald-500/20">
                                                <CheckCircle2 className="w-3 h-3" /> {t('cleanContainer')}
                                            </span>
                                        ) : (
                                            <span className="flex items-center gap-1 text-xs bg-red-500/10 text-red-400 px-2 py-1 rounded border border-red-500/20">
                                                <X className="w-3 h-3" /> {t('dirtyContainer')}
                                            </span>
                                        )}
                                    </div>
                                </div>

                                {/* Pickup Location */}
                                <div>
                                    <p className="text-xs text-gray-500 dark:text-slate-400 mb-1">{t('pickupLocation')}</p>
                                    <div className="text-sm text-gray-700 dark:text-slate-200">
                                        <PickupLocationDisplay
                                            address={selectedDonation.address || selectedDonation.location?.address || selectedDonation.donor?.address}
                                            latitude={selectedDonation.latitude}
                                            longitude={selectedDonation.longitude}
                                        />
                                    </div>
                                </div>

                                {/* Time */}
                                <div className="flex items-center gap-2 text-sm text-gray-500 dark:text-slate-400">
                                    <Clock className="w-4 h-4" />
                                    <span>{t('prepared', { time: new Date(selectedDonation.preparationTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) })}</span>
                                </div>
                            </div>

                            {/* Action Button */}
                            <div className="mt-6 pt-4 border-t border-gray-200 dark:border-slate-800">
                                {(() => {
                                    const remQty = selectedDonation.remainingQuantity ?? Math.max(0, Number(selectedDonation.quantity || 0) - Number(selectedDonation.claimedQuantity || 0));
                                    if (remQty > 0 && selectedDonation.status !== 'EXPIRED' && selectedDonation.status !== 'CANCELLED' && selectedDonation.status !== 'DELIVERED') {
                                        if (canClaim) {
                                            return (
                                                <div className="space-y-3">
                                                    <div className="flex items-center justify-between gap-2">
                                                        <label className="text-xs text-gray-500 dark:text-slate-400">
                                                            Quantity to claim (max {remQty} {selectedDonation.unit})
                                                        </label>
                                                        <input
                                                            type="number"
                                                            min={0.01}
                                                            max={remQty}
                                                            step="0.01"
                                                            value={claimQty || String(remQty)}
                                                            onChange={(e) => setClaimQty(e.target.value)}
                                                            className="w-28 px-2 py-1 text-sm rounded border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-900 dark:text-white"
                                                        />
                                                    </div>
                                                    <button
                                                        onClick={() => handleClaim(selectedDonation.id)}
                                                        disabled={claiming === selectedDonation.id}
                                                        className="w-full py-3 bg-emerald-500 hover:bg-emerald-400 disabled:bg-gray-200 dark:bg-slate-700 text-white rounded-lg font-semibold transition-all shadow-lg shadow-emerald-500/20 flex items-center justify-center gap-2"
                                                    >
                                                        {claiming === selectedDonation.id ? (
                                                            <>{t('claiming')}</>
                                                        ) : (
                                                            <>
                                                                <MapPin className="w-4 h-4" />
                                                                {t('claimThisFood')}
                                                            </>
                                                        )}
                                                    </button>
                                                </div>
                                            );
                                        }
                                        if (userRole === 'ngo' && !isVerified) {
                                            return (
                                                <div className="text-center p-3 bg-amber-500/10 text-amber-400 rounded-lg text-sm font-medium border border-amber-500/20">
                                                    ⏳ {t('verificationPending')} - Cannot claim until verified.
                                                </div>
                                            );
                                        }
                                        return (
                                            <div className="text-center p-3 bg-gray-100 dark:bg-slate-800 rounded-lg text-gray-500 dark:text-slate-400 text-sm">
                                                {t('loginAsNGO')}
                                            </div>
                                        );
                                    }
                                    return (
                                        <div>
                                            {userRole === 'volunteer' &&
                                            selectedDonation.volunteerId === user.id &&
                                            selectedDonation.status === 'CLAIMED' ? (
                                                <button
                                                    onClick={() => handleConfirmPickup(selectedDonation.id)}
                                                    disabled={processingId === selectedDonation.id}
                                                    className="w-full py-3 bg-emerald-500 hover:bg-emerald-400 text-white rounded-lg font-semibold transition-all"
                                                >
                                                    {processingId === selectedDonation.id ? t('processing') : t('confirmPickup')}
                                                </button>
                                            ) : userRole === 'volunteer' &&
                                              selectedDonation.volunteerId === user.id &&
                                              selectedDonation.status === 'PICKED_UP' ? (
                                                <button
                                                    onClick={() => handleConfirmDelivery(selectedDonation.id)}
                                                    disabled={processingId === selectedDonation.id}
                                                    className="w-full py-3 bg-emerald-500 hover:bg-emerald-400 text-white rounded-lg font-semibold transition-all"
                                                >
                                                    {processingId === selectedDonation.id ? t('processing') : t('confirmDelivery')}
                                                </button>
                                            ) : userRole === 'volunteer' ? (
                                                <div className="text-center p-3 bg-amber-500/10 text-amber-400 rounded-lg font-medium border border-amber-500/20">
                                                    {selectedDonation.volunteerId
                                                        ? 'Assigned to another volunteer'
                                                        : 'Awaiting volunteer assignment'}
                                                </div>
                                            ) : (
                                                <div className="text-center p-3 bg-amber-500/10 text-amber-400 rounded-lg font-medium border border-amber-500/20">{t('alreadyClaimedLabel')}</div>
                                            )}
                                        </div>
                                    );
                                })()}
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    )
}