/* eslint-disable @typescript-eslint/no-explicit-any */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import VolunteerDashboard from '../../../pages/dashboard/VolunteerDashboard';
import {
  getMyDeliveries,
  getUserProfile,
  getCompletedTrips,
  updateDonationStatus,
  updateClaimStatus,
  toggleAvailability,
} from '../../../services/api';
import { toast } from 'sonner';

vi.mock('../../../services/api', () => ({
  getMyDeliveries: vi.fn(),
  getUserProfile: vi.fn(),
  getCompletedTrips: vi.fn().mockResolvedValue([]),
  updateDonationStatus: vi.fn(),
  markAsDelivered: vi.fn(),
  updateClaimStatus: vi.fn(),
  deliverClaim: vi.fn(),
  updateUserProfile: vi.fn(),
  toggleAvailability: vi.fn(),
}));

describe('VolunteerDashboard - Volunteer Task Management', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(
      'user',
      JSON.stringify({
        id: 'vol-1',
        name: 'John Volunteer',
        role: 'VOLUNTEER',
      }),
    );
    vi.clearAllMocks();
    vi.mocked(getCompletedTrips).mockResolvedValue([]);
    vi.mocked(getUserProfile).mockResolvedValue({
      id: 'vol-1',
      name: 'John Volunteer',
      email: 'vol@test.com',
      role: 'VOLUNTEER',
      isAvailable: true,
      karmaPoints: 0,
      badges: [],
    });
  });

  it('fetches assigned deliveries via getMyDeliveries, labels Donation ID, and confirms pickup', async () => {
    vi.mocked(getMyDeliveries).mockResolvedValue([
      {
        id: '5a9a85d3-1111-4000-8000-000000000001',
        name: 'Vegetable Biryani',
        foodType: 'cooked',
        quantity: '10',
        unit: 'kg',
        donorId: 'donor-1',
        donorName: 'Spice Garden',
        donorTrustScore: 5,
        address: '12 MG Road',
        latitude: 12.97,
        longitude: 77.59,
        location: { lat: 12.97, lng: 77.59, address: '12 MG Road' },
        hygiene: { keptCovered: true, containerClean: true },
        preparationTime: new Date(),
        expiryTime: new Date(Date.now() + 3600_000),
        createdAt: new Date().toISOString(),
        status: 'CLAIMED',
        claimedById: 'ngo-12345678',
        volunteerId: 'vol-1',
        imageUrls: [],
      },
    ]);
    vi.mocked(updateDonationStatus).mockResolvedValue({ status: 'PICKED_UP' } as any);

    render(<VolunteerDashboard />);

    await waitFor(() => {
      expect(getMyDeliveries).toHaveBeenCalledTimes(1);
      expect(screen.getByText('Donation ID: 5a9a85d3')).toBeTruthy();
      expect(screen.getByText('Vegetable Biryani')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'confirmPickup' }));

    await waitFor(() => {
      expect(updateDonationStatus).toHaveBeenCalledWith(
        '5a9a85d3-1111-4000-8000-000000000001',
        'PICKED_UP',
      );
      expect(toast.success).toHaveBeenCalled();
    });
  });

  it('allows unavailable volunteer to complete existing assigned missions and surfaces 403 error message clearly', async () => {
    vi.mocked(getUserProfile).mockResolvedValue({
      id: 'vol-1',
      name: 'John Volunteer',
      email: 'vol@test.com',
      role: 'VOLUNTEER',
      isAvailable: false,
      karmaPoints: 0,
      badges: [],
    });
    vi.mocked(getMyDeliveries).mockResolvedValue([
      {
        id: '5a9a85d3-1111-4000-8000-000000000002',
        name: 'Fresh Bread',
        foodType: 'bakery',
        quantity: '5',
        unit: 'kg',
        donorId: 'donor-1',
        donorName: 'Bakery',
        donorTrustScore: 5,
        address: '5 Baker St',
        latitude: 12.97,
        longitude: 77.59,
        location: { lat: 12.97, lng: 77.59, address: '5 Baker St' },
        hygiene: { keptCovered: true, containerClean: true },
        preparationTime: new Date(),
        expiryTime: new Date(Date.now() + 3600_000),
        createdAt: new Date().toISOString(),
        status: 'CLAIMED',
        claimedById: 'ngo-12345678',
        volunteerId: 'vol-1',
        imageUrls: [],
      },
    ]);
    vi.mocked(updateDonationStatus).mockRejectedValueOnce({
      response: { data: { message: 'You are not authorized to update this donation status' } },
    });

    render(<VolunteerDashboard />);

    await waitFor(() => {
      expect(screen.getByText('Not Accepting Assignments')).toBeTruthy();
      expect(screen.getByText('Mission Assigned')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'confirmPickup' })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'confirmPickup' }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        'You are not authorized to update this donation status',
      );
    });

    // Availability toggle updates profile state cleanly
    vi.mocked(toggleAvailability).mockResolvedValue({ isAvailable: true } as any);
    fireEvent.click(screen.getByText('unavailable'));
    await waitFor(() => {
      expect(toggleAvailability).toHaveBeenCalledWith(true);
    });
  });

  it('calls updateClaimStatus with claimId when assigned an individual partial claim', async () => {
    vi.mocked(getMyDeliveries).mockResolvedValue([
      {
        id: 'don-split-uuid',
        claimId: 'claim-part-1111',
        name: 'Split Tray Curry',
        foodType: 'cooked',
        quantity: '25',
        unit: 'kg',
        donorId: 'donor-1',
        donorName: 'Spice Garden',
        donorTrustScore: 5,
        address: '12 MG Road',
        latitude: 12.97,
        longitude: 77.59,
        location: { lat: 12.97, lng: 77.59, address: '12 MG Road' },
        hygiene: { keptCovered: true, containerClean: true },
        preparationTime: new Date(),
        expiryTime: new Date(Date.now() + 3600_000),
        createdAt: new Date().toISOString(),
        status: 'CLAIMED',
        claimedById: 'ngo-a',
        ngo: { organizationName: 'Hope Trust' },
        volunteerId: 'vol-1',
        imageUrls: [],
      },
    ]);
    vi.mocked(updateClaimStatus).mockResolvedValue({ status: 'PICKED_UP' } as any);

    render(<VolunteerDashboard />);

    await waitFor(() => {
      expect(screen.getByText('Claim ID: claim-pa')).toBeTruthy();
      expect(screen.getByText(/25 kg/)).toBeTruthy();
      expect(screen.getByText(/Hope Trust/)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'confirmPickup' }));

    await waitFor(() => {
      expect(updateClaimStatus).toHaveBeenCalledWith('claim-part-1111', 'PICKED_UP');
    });
  });
});
