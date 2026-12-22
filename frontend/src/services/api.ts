import axios, { type InternalAxiosRequestConfig } from 'axios';

// Axios instance
const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000';

const api = axios.create({
  baseURL: API_URL,
  headers: { 'Content-Type': 'application/json' },
});

// Attach JWT token to every request
api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Handle 401 responses - expired or invalid token → redirect to login
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401 && localStorage.getItem('token')) {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      window.location.replace('/login');
    }
    return Promise.reject(error);
  },
);

// Types

export type UserRole = 'DONOR' | 'NGO' | 'VOLUNTEER' | 'ADMIN';
export type DonationStatus =
  | 'AVAILABLE'
  | 'PARTIALLY_CLAIMED'
  | 'FULLY_CLAIMED'
  | 'PARTIALLY_DELIVERED'
  | 'CLAIMED'
  | 'PICKED_UP'
  | 'DELIVERED'
  | 'EXPIRED'
  | 'CANCELLED';
export type DonationClaimStatus =
  | 'CLAIMED'
  | 'PICKED_UP'
  | 'DELIVERED'
  | 'CANCELLED'
  | 'EXPIRED';
export type FoodType = 'cooked' | 'raw' | 'packaged' | 'fruits' | 'bakery' | 'dairy';

export interface DonationClaim {
  id: string;
  donationId: string;
  ngoId: string;
  volunteerId?: string | null;
  quantity: number;
  status: DonationClaimStatus;
  claimedAt: Date;
  estimatedPickupTime?: Date;
  expiresAt?: Date;
  pickedUpAt?: Date;
  deliveredAt?: Date;
  cancelledAt?: Date;
  expiredAt?: Date;
  ngo?: DonationParticipant;
  volunteer?: DonationParticipant | null;
  donation?: Donation;
}

export interface DonationParticipant {
  id?: string;
  name?: string;
  organizationName?: string | null;
  organizationType?: string | null;
  role?: UserRole;
  isVerified?: boolean;
  isActive?: boolean;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  phone?: string | null;
  email?: string;
  trustScore?: number;
  vehicleType?: string | null;
  vehicleNumber?: string | null;
}

export interface Donation {
  id: string;
  name: string;
  foodType: FoodType;
  quantity: string;
  unit: string;
  description?: string;
  donorId: string;
  donorName: string;
  donorTrustScore: number;
  address: string;
  latitude: number;
  longitude: number;
  location: {
    lat: number;
    lng: number;
    address: string;
  };
  hygiene: {
    keptCovered: boolean;
    containerClean: boolean;
  };
  preparationTime: Date;
  expiryTime: Date;
  createdAt: Date;
  claimedAt?: Date;
  pickedUpAt?: Date;
  deliveredAt?: Date;
  cancelledAt?: Date;
  estimatedPickupTime?: Date;
  status: DonationStatus;
  claimedQuantity?: number;
  pickedUpQuantity?: number;
  deliveredQuantity?: number;
  remainingQuantity?: number;
  claims?: DonationClaim[];
  claimedById?: string | null;
  claimedBy?: DonationParticipant | string | null;
  volunteerId?: string | null;
  volunteer?: DonationParticipant | null;
  donor?: DonationParticipant;
  imageUrls: string[];
}

export type DonationDetail = Donation;

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  phoneNumber?: string;
  phone?: string;
  isVerified?: boolean;
  token?: string;
  verified?: boolean;
  organizationName?: string;
  organizationType?: string;
  address?: string;
  latitude?: number;
  longitude?: number;
  trustScore?: number;
  karmaPoints?: number;
  badges?: string[];
  vehicleType?: string;
  vehicleNumber?: string;
  isAvailable?: boolean;
  isBlacklisted?: boolean;
  blacklistReason?: string | null;
  blacklistedAt?: string | null;
  unblacklistedAt?: string | null;
  badgeCatalog?: {
    id: string;
    name: string;
    icon: string;
    description: string;
    earned: boolean;
    requirement: number;
  }[];
  level?: number;
  nextLevelPoints?: number;
  impactStats?: {
    totalDonations: number;
    mealsProvided: number;
    kgSaved: number;
  };
}

export type Notification = {
  id: string;
  title: string;
  message: string;
  type: 'food_claimed' | 'pickup_assigned' | 'delivery_confirmed' | 'near_expiry' | 'new_food_nearby';
  read: boolean;
  createdAt: Date;
};

export type Badge = {
  id: string;
  name: string;
  icon: string;
  description: string;
  earned?: boolean;
  requirement?: number;
};

// Auth

export const loginUser = async (email: string, password?: string) => {
  if (!password) throw new Error('Password is required');
  const response = await api.post('/auth/login', { email, password });
  return response.data.data;
};

export const registerUser = async (data: FormData | Record<string, string>) => {
  let payload: FormData | Record<string, string>;
  const headers: Record<string, string> = {};

  if (data instanceof FormData) {
    const currentRole = data.get('role');
    if (currentRole && typeof currentRole === 'string') {
      data.set('role', currentRole.toUpperCase());
    }
    payload = data;
    headers['Content-Type'] = 'multipart/form-data';
  } else {
    payload = { ...data, role: String((data as Record<string, string>).role).toUpperCase() };
  }

  const response = await api.post('/auth/register', payload, { headers });
  return response.data.data;
};

export const getUserProfile = async (): Promise<User> => {
  const response = await api.get('/auth/profile');
  // Backend returns the user object directly (not wrapped in { data: ... })
  const raw = response.data;
  // Handle both wrapped ({ data: user }) and flat (user) shapes
  const user = raw?.id ? raw : (raw?.data ?? raw);

  if (!user?.id) {
    throw new Error('Failed to fetch profile');
  }

  const profile = {
    ...user,
    phoneNumber: user.phoneNumber || user.phone || '',
    karmaPoints: user.karmaPoints || 0,
    badges: user.badges || [],
    badgeCatalog: user.badgeCatalog || [],
    level: user.level || 1,
    nextLevelPoints: user.nextLevelPoints || 0,
    impactStats: user.impactStats || {
      totalDonations: 0,
      mealsProvided: 0,
      kgSaved: 0,
    },
  };

  // Sync key fields to localStorage so other pages see up-to-date data
  const stored = JSON.parse(localStorage.getItem('user') || '{}');
  localStorage.setItem('user', JSON.stringify({ ...stored, ...profile }));

  return profile;
};

export const updateUserProfile = async (data: Partial<User>) => {
  const allowedPayload: Record<string, unknown> = {};
  const dtoFields: (keyof User)[] = [
    'name',
    'phone',
    'organizationName',
    'organizationType',
    'address',
    'latitude',
    'longitude',
    'vehicleType',
    'vehicleNumber',
    'isAvailable',
  ];

  for (const field of dtoFields) {
    if (data[field] !== undefined) {
      allowedPayload[field] = data[field];
    }
  }
  if (allowedPayload.phone === undefined && data.phoneNumber !== undefined) {
    allowedPayload.phone = data.phoneNumber;
  }

  const response = await api.patch('/auth/profile', allowedPayload);
  return response.data.data || response.data;
};

// Donations

export interface RawDonation {
  id?: string | number;
  quantity?: string | number;
  status?: string;
  latitude?: string | number;
  longitude?: string | number;
  address?: string;
  donorName?: string;
  donorTrustScore?: string | number;
  hygiene?: string | { keptCovered: boolean; containerClean: boolean };
  foodType?: string;
  expiryTime?: string | Date;
  preparationTime?: string | Date;
  createdAt?: string | Date;
  claimedAt?: string | Date | null;
  pickedUpAt?: string | Date | null;
  deliveredAt?: string | Date | null;
  estimatedPickupTime?: string | Date | null;
  imageUrls?: string | string[];
  volunteerId?: string | null;
  claimedById?: string | null;
  donor?: DonationParticipant;
  claimedBy?: DonationParticipant | string | null;
  volunteer?: DonationParticipant | null;
  claimedQuantity?: number | string;
  pickedUpQuantity?: number | string;
  deliveredQuantity?: number | string;
  remainingQuantity?: number | string;
  claims?: RawClaim[];
  [key: string]: unknown;
}

export interface RawClaim {
  id?: string;
  donationId?: string;
  ngoId?: string;
  volunteerId?: string | null;
  quantity?: number | string;
  status?: string;
  claimedAt?: string | Date;
  estimatedPickupTime?: string | Date | null;
  expiresAt?: string | Date | null;
  pickedUpAt?: string | Date | null;
  deliveredAt?: string | Date | null;
  cancelledAt?: string | Date | null;
  expiredAt?: string | Date | null;
  ngo?: DonationParticipant;
  volunteer?: DonationParticipant | null;
  donation?: RawDonation;
  [key: string]: unknown;
}

export const mapRawClaim = (item: RawClaim): DonationClaim => ({
  id: String(item.id || ''),
  donationId: String(item.donationId || item.donation?.id || ''),
  ngoId: String(item.ngoId || ''),
  volunteerId: item.volunteerId ?? null,
  quantity: Number(item.quantity ?? 0),
  status: (item.status || 'CLAIMED') as DonationClaimStatus,
  claimedAt: item.claimedAt ? new Date(item.claimedAt) : new Date(),
  estimatedPickupTime: item.estimatedPickupTime
    ? new Date(item.estimatedPickupTime)
    : undefined,
  expiresAt: item.expiresAt ? new Date(item.expiresAt) : undefined,
  pickedUpAt: item.pickedUpAt ? new Date(item.pickedUpAt) : undefined,
  deliveredAt: item.deliveredAt ? new Date(item.deliveredAt) : undefined,
  cancelledAt: item.cancelledAt ? new Date(item.cancelledAt) : undefined,
  expiredAt: item.expiredAt ? new Date(item.expiredAt) : undefined,
  ngo: item.ngo,
  volunteer: item.volunteer ?? null,
  donation: item.donation ? mapRawDonation(item.donation) : undefined,
});

export const mapRawDonation = (item: RawDonation): Donation => {
  const totalQty = Number(item.quantity ?? 0);
  const claimedQty = Number(item.claimedQuantity ?? 0);
  const remainingQty =
    item.remainingQuantity !== undefined
      ? Number(item.remainingQuantity)
      : Math.max(0, Number((totalQty - claimedQty).toFixed(2)));

  return {
    ...(item as unknown as Donation),
    id: String(item.id),
    quantity: String(item.quantity ?? ''),
    claimedQuantity: claimedQty,
    pickedUpQuantity: Number(item.pickedUpQuantity ?? 0),
    deliveredQuantity: Number(item.deliveredQuantity ?? 0),
    remainingQuantity: remainingQty,
    claims: Array.isArray(item.claims)
      ? item.claims.map((c) => mapRawClaim(c))
      : undefined,
    status: (item.status || 'AVAILABLE') as DonationStatus,
    address: item.address || '',
    latitude: item.latitude !== undefined && item.latitude !== null ? Number(item.latitude) : 0,
    longitude: item.longitude !== undefined && item.longitude !== null ? Number(item.longitude) : 0,
    location: {
      lat: item.latitude !== undefined && item.latitude !== null ? Number(item.latitude) : 0,
      lng: item.longitude !== undefined && item.longitude !== null ? Number(item.longitude) : 0,
      address: item.address || '',
    },
    donorName: item.donorName || 'Community Donor',
    donorTrustScore: Number(item.donorTrustScore) || 5.0,
    hygiene:
      typeof item.hygiene === 'string'
        ? JSON.parse(item.hygiene)
        : (item.hygiene || { keptCovered: true, containerClean: true }),
    foodType: (item.foodType || 'cooked') as FoodType,
    expiryTime: item.expiryTime
      ? new Date(item.expiryTime)
      : new Date(Date.now() + 24 * 60 * 60 * 1000),
    preparationTime: item.preparationTime
      ? new Date(item.preparationTime)
      : new Date(),
    createdAt: item.createdAt ? new Date(item.createdAt) : new Date(),
    claimedAt: item.claimedAt ? new Date(item.claimedAt) : undefined,
    pickedUpAt: item.pickedUpAt ? new Date(item.pickedUpAt) : undefined,
    deliveredAt: item.deliveredAt ? new Date(item.deliveredAt) : undefined,
    estimatedPickupTime: item.estimatedPickupTime
      ? new Date(item.estimatedPickupTime)
      : undefined,
    imageUrls: Array.isArray(item.imageUrls)
      ? item.imageUrls
      : typeof item.imageUrls === 'string' && item.imageUrls
        ? item.imageUrls.split(',')
        : [],
  };
};

export interface PaginationMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface DonationFilters {
  status?: string[];
  role?: string;
  userId?: string;
  foodType?: string;
  latitude?: number;
  longitude?: number;
  radiusMeters?: number;
  page?: number;
  limit?: number;
}

export const getDonationsPaginated = async (
  filters?: DonationFilters,
): Promise<{ data: Donation[]; meta: PaginationMeta }> => {
  const params: Record<string, string | number> = {};
  if (filters?.status?.length) {
    params.status = filters.status.join(',');
  }
  if (filters?.foodType && filters.foodType !== 'ALL') {
    params.foodType = filters.foodType;
  }
  if (filters?.latitude !== undefined && filters?.longitude !== undefined) {
    params.latitude = filters.latitude;
    params.longitude = filters.longitude;
    if (filters.radiusMeters !== undefined) {
      params.radiusMeters = filters.radiusMeters;
    }
  }
  if (filters?.page !== undefined) {
    params.page = filters.page;
  }
  if (filters?.limit !== undefined) {
    params.limit = filters.limit;
  }

  const response = await api.get('/donations', { params });

  const rawList = Array.isArray(response.data)
    ? response.data
    : Array.isArray(response.data?.data)
      ? response.data.data
      : [];

  let data = rawList.map((item: RawDonation) => mapRawDonation(item));

  // Filter out expired donations (by status or by time)
  data = data.filter((d: Donation) => {
    if (d.status === 'EXPIRED') return false;
    if (d.expiryTime && new Date(d.expiryTime).getTime() < Date.now()) return false;
    return true;
  });

  const meta: PaginationMeta = response.data?.meta ?? {
    total: data.length,
    page: filters?.page ?? 1,
    limit: filters?.limit ?? Math.max(data.length, 20),
    totalPages: data.length > 0 ? 1 : 0,
  };

  return { data, meta };
};

export const getDonations = async (filters?: DonationFilters) => {
  const { data } = await getDonationsPaginated({
    limit: 100,
    ...filters,
  });
  return data;
};

export interface CreateDonationPayload {
  name: string;
  foodType: string;
  quantity: string | number;
  unit: string;
  description?: string;
  preparationTime: Date | string;
  expiryTime: Date | string;
  donorId?: string;
  donorName?: string;
  donorTrustScore?: number;
  location?: { lat: number; lng: number; address?: string };
  hygiene?: { keptCovered: boolean; containerClean: boolean };
}

export const createDonation = async (data: CreateDonationPayload, images: File[] = []) => {
  const formData = new FormData();

  formData.append('name', data.name);
  formData.append('foodType', data.foodType);
  formData.append('quantity', data.quantity.toString());
  formData.append('unit', data.unit);
  formData.append('description', data.description || '');

  const toISO = (val: Date | string) =>
    val instanceof Date ? val.toISOString() : val;

  formData.append('preparationTime', toISO(data.preparationTime));
  formData.append('expiryTime', toISO(data.expiryTime));

  if (data.donorId !== undefined && data.donorId !== null) {
    formData.append('donorId', String(data.donorId));
  }
  if (data.donorName !== undefined && data.donorName !== null) {
    formData.append('donorName', String(data.donorName));
  }
  if (data.donorTrustScore) {
    formData.append('donorTrustScore', data.donorTrustScore.toString());
  }

  if (data.location) {
    formData.append('latitude', data.location.lat.toString());
    formData.append('longitude', data.location.lng.toString());
    if (data.location.address && data.location.address.trim()) {
      formData.append('address', data.location.address.trim());
    }
  }

  if (data.hygiene) {
    formData.append('hygiene', JSON.stringify(data.hygiene));
  }

  images.forEach((file) => formData.append('images', file));

  const response = await api.post('/donations', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });

  return response.data;
};

export const claimDonation = async (
  id: string,
  options?: { quantity?: number; estimatedPickupTime?: string; expiresInMinutes?: number },
) => {
  if (options?.quantity !== undefined) {
    const response = await api.post(`/donations/${id}/claims`, {
      quantity: options.quantity,
      estimatedPickupTime: options.estimatedPickupTime || new Date().toISOString(),
      ...(options.expiresInMinutes ? { expiresInMinutes: options.expiresInMinutes } : {}),
    });
    return response.data;
  }
  const response = await api.patch(`/donations/${id}/claim`, {
    estimatedPickupTime: options?.estimatedPickupTime || new Date().toISOString(),
  });
  return response.data;
};

export const cancelDonation = async (id: string): Promise<Donation> => {
  const response = await api.patch(`/donations/${id}/cancel`);
  return mapRawDonation(response.data);
};

export const createClaim = async (
  donationId: string,
  payload: { quantity: number; estimatedPickupTime?: string; expiresInMinutes?: number },
): Promise<DonationClaim> => {
  const response = await api.post(`/donations/${donationId}/claims`, {
    quantity: payload.quantity,
    estimatedPickupTime: payload.estimatedPickupTime || new Date().toISOString(),
    ...(payload.expiresInMinutes ? { expiresInMinutes: payload.expiresInMinutes } : {}),
  });
  return mapRawClaim(response.data);
};

export const getMyClaims = async (params?: {
  page?: number;
  limit?: number;
  status?: string;
}): Promise<{ data: DonationClaim[]; meta: PaginationMeta }> => {
  const response = await api.get('/donations/my-claims', {
    params: { limit: 100, ...params },
  });
  const rawList = Array.isArray(response.data?.data) ? response.data.data : [];
  const data = rawList.map((c: RawClaim) => mapRawClaim(c));
  const meta: PaginationMeta = response.data?.meta ?? {
    total: data.length,
    page: params?.page ?? 1,
    limit: params?.limit ?? 100,
    totalPages: data.length > 0 ? 1 : 0,
  };
  return { data, meta };
};

export const getMyDonations = async (params?: {
  page?: number;
  limit?: number;
}): Promise<{ data: Donation[]; meta: PaginationMeta }> => {
  const response = await api.get('/donations/my-donations', {
    params: { limit: 100, ...params },
  });
  const rawList = Array.isArray(response.data?.data) ? response.data.data : [];
  const data = rawList.map((d: RawDonation) => mapRawDonation(d));
  const meta: PaginationMeta = response.data?.meta ?? {
    total: data.length,
    page: params?.page ?? 1,
    limit: params?.limit ?? 100,
    totalPages: data.length > 0 ? 1 : 0,
  };
  return { data, meta };
};

export const getDonationClaims = async (
  donationId: string,
  params?: { page?: number; limit?: number; status?: string },
): Promise<{ data: DonationClaim[]; meta: PaginationMeta }> => {
  const response = await api.get(`/donations/${donationId}/claims`, { params });
  const rawList = Array.isArray(response.data?.data) ? response.data.data : [];
  const data = rawList.map((c: RawClaim) => mapRawClaim(c));
  const meta: PaginationMeta = response.data?.meta ?? {
    total: data.length,
    page: params?.page ?? 1,
    limit: params?.limit ?? 20,
    totalPages: data.length > 0 ? 1 : 0,
  };
  return { data, meta };
};

export const updateClaimStatus = async (
  claimId: string,
  status: DonationClaimStatus,
) => {
  const response = await api.patch(`/claims/${claimId}/status`, { status });
  return response.data;
};

export const deliverClaim = async (claimId: string) => {
  const response = await api.patch(`/claims/${claimId}/deliver`);
  return response.data;
};

export const cancelClaim = async (claimId: string) => {
  const response = await api.delete(`/claims/${claimId}`);
  return response.data;
};

export const updateDonationStatus = async (id: string, status: DonationStatus) => {
  const response = await api.patch(`/donations/${id}/status`, { status });
  return response.data;
};

export const markAsDelivered = async (id: string) => {
  const response = await api.patch(`/donations/${id}/deliver`);
  return response.data;
};

// Notifications - persisted in backend DB

export interface RawNotification {
  id?: string;
  type?: string;
  createdAt?: string | Date;
  [key: string]: unknown;
}

export const getNotifications = async (): Promise<Notification[]> => {
  const response = await api.get('/notifications');
  const raw = Array.isArray(response.data) ? response.data : (response.data?.data || []);
  return raw.map((n: RawNotification) => ({
    ...n,
    type: (['food_claimed', 'pickup_assigned', 'delivery_confirmed', 'near_expiry', 'new_food_nearby'].includes(n.type as string)
      ? n.type
      : 'new_food_nearby') as Notification['type'],
    createdAt: new Date(n.createdAt as string | number),
  }));
};

export const markNotificationRead = async (id: string) => {
  await api.patch(`/notifications/${id}/read`);
};

export const markAllNotificationsRead = async () => {
  await api.patch('/notifications/read-all');
};

// Stats API

export interface CommunityStats {
  totalDonations: number;
  deliveredDonations: number;
  activeDonations: number;
  mealsProvided: number;
  kgRescued: number;
  co2Saved: number;
  totalDonors: number;
  totalNGOs: number;
  totalVolunteers: number;
}

export interface MonthlyStatPoint {
  label: string;
  total: number;
  delivered: number;
  claimed: number;
  meals: number;
}

export const getCommunityStats = async (): Promise<CommunityStats> => {
  try {
    const response = await api.get('/donations/stats/community');
    return response.data?.data || response.data || {};
  } catch {
    return {
      totalDonations: 0, deliveredDonations: 0, activeDonations: 0,
      mealsProvided: 0, kgRescued: 0, co2Saved: 0,
      totalDonors: 0, totalNGOs: 0, totalVolunteers: 0,
    };
  }
};

export const getMonthlyStats = async (): Promise<MonthlyStatPoint[]> => {
  try {
    const response = await api.get('/donations/stats/monthly');
    return response.data?.data || [];
  } catch {
    return [];
  }
};

export interface LeaderboardEntry {
  id: string;
  name: string;
  role: 'Donor' | 'NGO' | 'Volunteer';
  score: number;
}

export const getLeaderboard = async (scope: string = 'all', role?: string): Promise<LeaderboardEntry[]> => {
  try {
    const params: Record<string, string> = { scope };
    if (role) params.role = role;
    const response = await api.get('/donations/leaderboard', { params });
    return response.data?.data || [];
  } catch {
    return [];
  }
};

export const getCompletedTrips = async (userId: string): Promise<Donation[]> => {
  try {
    const res = await api.get('/donations/my-deliveries', {
      params: { status: 'DELIVERED' },
    });
    const rawClaims = Array.isArray(res.data) ? res.data : [];
    if (rawClaims.length > 0) {
      return rawClaims.map((raw: RawClaim) => {
        const claim = mapRawClaim(raw);
        const parent = claim.donation;
        return {
          ...(parent || ({} as Donation)),
          id: parent?.id || claim.donationId || claim.id,
          claimId: claim.id,
          quantity: String(claim.quantity),
          status: claim.status as unknown as DonationStatus,
          name: parent?.name || 'Food Delivery',
          foodType: parent?.foodType || 'cooked',
          unit: parent?.unit || 'units',
          donorName: parent?.donorName || 'Community Donor',
          donorId: parent?.donorId || '',
          donorTrustScore: parent?.donorTrustScore ?? 5.0,
          address: parent?.address || '',
          latitude: parent?.latitude ?? 0,
          longitude: parent?.longitude ?? 0,
          location: parent?.location || { lat: 0, lng: 0, address: '' },
          hygiene: parent?.hygiene || { keptCovered: true, containerClean: true },
          preparationTime: parent?.preparationTime || new Date(),
          expiryTime: parent?.expiryTime || new Date(),
          createdAt: parent?.createdAt || claim.claimedAt,
          deliveredAt: claim.deliveredAt,
          claimedById: claim.ngoId,
          volunteerId: claim.volunteerId ?? userId,
          imageUrls: parent?.imageUrls || [],
        };
      });
    }
  } catch {
    // Fallback to donations feed below if offline or unmocked in isolated tests
  }

  const response = await api.get('/donations', {
    params: { status: 'DELIVERED,PARTIALLY_DELIVERED', limit: 100 },
  });
  const rawList = Array.isArray(response.data)
    ? response.data
    : Array.isArray(response.data?.data)
      ? response.data.data
      : [];
  return rawList
    .filter((item: RawDonation) => item.volunteerId === userId)
    .map((item: RawDonation) => mapRawDonation(item));
};

export const toggleAvailability = async (isAvailable: boolean): Promise<User> => {
  const response = await api.patch('/auth/profile', { isAvailable });
  return response.data.data || response.data;
};

// Admin API
export const adminAPI = {
  getPendingNGOs: () => api.get('/admin/pending-ngos'),
  verifyNGO: (id: string) => api.patch(`/admin/verify/${id}`),

  getAllUsers: () => api.get('/admin/users'),
  toggleUserStatus: (id: string) => api.patch(`/admin/users/${id}/toggle-status`),
  blacklistDonor: (id: string, reason: string) =>
    api.patch(`/admin/users/${id}/blacklist`, { reason }),
  unblacklistDonor: (id: string, reason?: string) =>
    api.patch(`/admin/users/${id}/unblacklist`, reason ? { reason } : {}),
  getBlacklistHistory: (id: string) =>
    api.get(`/admin/users/${id}/blacklist-history`),

  getAllDonations: (params?: { page?: number; limit?: number; category?: string }) =>
    api.get('/admin/donations', { params }),
  getDonationById: (id: string) => api.get(`/donations/${id}`),

  // Support Tickets (admin-only: view all, update status)
  getAllTickets: () => api.get('/admin/tickets'),
  updateTicket: (id: string, data: { status?: string; adminNote?: string }) =>
    api.patch(`/admin/tickets/${id}`, data),

  // Flagged Food
  getFlaggedDonations: () => api.get('/admin/flagged'),
  flagDonation: (donationId: string, reason: string) =>
    api.post('/admin/flagged', { donationId, reason }),
  updateFlaggedDonation: (id: string, data: { status: string; adminNote?: string }) =>
    api.patch(`/admin/flagged/${id}`, data),

  // Admin Notifications
  getAdminNotifications: () => api.get('/admin/notifications'),
};

// ── User-facing support ticket API (any authenticated user) ────────────────
export const supportAPI = {
  getMyTickets: () => api.get('/support/tickets'),
  createTicket: (data: { subject: string; description: string; priority?: string }) =>
    api.post('/support/tickets', data),
};

// ── Volunteer deliveries ────────────────────────────────────────────────────
export interface VolunteerDeliveryRecord
  extends Omit<Donation, 'createdAt' | 'donor'> {
  claimId?: string;
  address: string;
  latitude: number;
  longitude: number;
  claimedById: string | null;
  volunteerId: string | null;
  createdAt: string;
  ngo?: DonationParticipant;
  donor?: {
    id?: string;
    organizationName?: string;
    name?: string;
    address?: string;
    phone?: string;
  };
}

export const getMyDeliveries = async (): Promise<VolunteerDeliveryRecord[]> => {
  const res = await api.get('/donations/my-deliveries');
  const raw = Array.isArray(res.data) ? res.data : [];
  return raw.map((item: RawClaim & RawDonation) => {
    // Support both Phase 4 claim records (with nested donation) and legacy direct donation objects
    if (item.donation && item.ngoId) {
      const claim = mapRawClaim(item);
      const parent = claim.donation!;
      return {
        ...parent,
        id: parent.id || claim.donationId,
        claimId: claim.id,
        quantity: String(claim.quantity),
        status: claim.status as unknown as DonationStatus,
        claimedById: claim.ngoId,
        volunteerId: claim.volunteerId ?? null,
        claimedAt: claim.claimedAt,
        estimatedPickupTime: claim.estimatedPickupTime,
        pickedUpAt: claim.pickedUpAt,
        deliveredAt: claim.deliveredAt,
        createdAt: parent.createdAt instanceof Date
          ? parent.createdAt.toISOString()
          : new Date().toISOString(),
        ngo: claim.ngo,
        donor: parent.donor
          ? {
              id: parent.donor.id,
              name: parent.donor.name,
              organizationName: parent.donor.organizationName ?? undefined,
              address: parent.donor.address ?? undefined,
              phone: parent.donor.phone ?? undefined,
            }
          : undefined,
      };
    }

    const mapped = mapRawDonation(item);
    return {
      ...mapped,
      claimId: undefined,
      claimedById: mapped.claimedById ?? null,
      volunteerId: mapped.volunteerId ?? null,
      createdAt:
        typeof item.createdAt === 'string'
          ? item.createdAt
          : mapped.createdAt.toISOString(),
      donor: mapped.donor
        ? {
            id: mapped.donor.id,
            name: mapped.donor.name,
            organizationName: mapped.donor.organizationName ?? undefined,
            address: mapped.donor.address ?? undefined,
            phone: mapped.donor.phone ?? undefined,
          }
        : undefined,
    };
  });
};

// Feedback API

export interface FeedbackItem {
  id: string;
  rating: number;
  comment: string | null;
  donationId: string;
  ngoId: string;
  createdAt: string;
  ngo?: { id: string; name: string };
}

export const createFeedback = async (data: { donationId: string; rating: number; comment?: string }): Promise<FeedbackItem> => {
  const response = await api.post('/feedback', data);
  return response.data;
};

export const getFeedbackForDonation = async (donationId: string): Promise<FeedbackItem[]> => {
  const response = await api.get(`/feedback/donation/${donationId}`);
  return response.data;
};

export const getDonorAverageRating = async (donorId: string): Promise<{ averageScore: number; totalReviews: number }> => {
  const response = await api.get(`/feedback/donor/${donorId}/average`);
  return response.data;
};

export default api;