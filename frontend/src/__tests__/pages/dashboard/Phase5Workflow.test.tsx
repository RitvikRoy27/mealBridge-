/* eslint-disable @typescript-eslint/no-explicit-any */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import NGODashboard from '../../../pages/dashboard/NGODashboard';
import DonorHome from '../../../pages/dashboard/DonorHome';
import DashboardLayout from '../../../layouts/DashboardLayout';
import { PickupLocationDisplay } from '../../../components/mealbridge/PickupLocationDisplay';
import {
  getDonations,
  getMyClaims,
  getMyDonations,
  cancelDonation,
  getUserProfile,
  getNotifications,
} from '../../../services/api';
import { clearGeocodingCache } from '../../../services/geocoding';

describe('Phase 5 Workflows: Cancel Listing, NGO Statuses, Location Fallback & ID Consistency', () => {
  beforeEach(() => {
    clearGeocodingCache();
    localStorage.clear();
    vi.clearAllMocks();
  });

  it('renders clean "NGO" header role subtitle instead of "NGO Dispatch"', async () => {
    localStorage.setItem('token', 'ngo-jwt');
    localStorage.setItem(
      'user',
      JSON.stringify({ id: 'ngo-1', name: 'Hope NGO', role: 'NGO', isVerified: true }),
    );
    vi.mocked(getUserProfile).mockResolvedValue({
      id: 'ngo-1',
      name: 'Hope NGO',
      role: 'NGO',
      email: 'ngo@mealbridge.test',
    } as any);
    vi.mocked(getNotifications).mockResolvedValue([] as any);

    render(
      <MemoryRouter initialEntries={['/dashboard/ngo']}>
        <DashboardLayout />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('NGO')).toBeTruthy();
    });
    expect(screen.queryByText('NGO Dispatch')).toBeNull();
  });

  it('maps NGO claim statuses accurately ("Awaiting Pickup", "Waiting for Delivery", "Cancelled") and displays Claim ID + Donation ID', async () => {
    localStorage.setItem(
      'user',
      JSON.stringify({
        id: 'ngo-1',
        name: 'Hope Shelter',
        organizationName: 'Hope Shelter',
        role: 'NGO',
        isVerified: true,
      }),
    );

    vi.mocked(getDonations).mockResolvedValue([
      {
        id: '5a9a85d3-0000-0000-0000-000000000001',
        name: 'Milk Containers',
        foodType: 'dairy',
        quantity: '20',
        claimedQuantity: 0,
        remainingQuantity: 20,
        unit: 'liters',
        donorId: 'donor-1',
        donorName: 'Dairy Co',
        donorTrustScore: 4.9,
        address: '',
        latitude: 22.52431,
        longitude: 88.34166,
        location: { lat: 22.52431, lng: 88.34166, address: '' },
        hygiene: { keptCovered: true, containerClean: true },
        preparationTime: new Date(),
        expiryTime: new Date(Date.now() + 5 * 3600000),
        createdAt: new Date(),
        status: 'AVAILABLE',
        imageUrls: [],
      },
    ]);

    vi.mocked(getMyClaims).mockResolvedValue({
      data: [
        {
          id: 'fbb05c78-0000-0000-0000-000000000001',
          donationId: '5a9a85d3-0000-0000-0000-000000000001',
          ngoId: 'ngo-1',
          quantity: 10,
          status: 'CLAIMED',
          claimedAt: new Date(),
          donation: {
            id: '5a9a85d3-0000-0000-0000-000000000001',
            name: 'Milk Containers',
            unit: 'liters',
            donorName: 'Dairy Co',
            location: { lat: 22.52431, lng: 88.34166, address: '' },
          } as any,
        },
        {
          id: 'cccc1111-0000-0000-0000-000000000002',
          donationId: '6b8b96e4-0000-0000-0000-000000000002',
          ngoId: 'ngo-1',
          quantity: 12,
          status: 'PICKED_UP',
          claimedAt: new Date(),
          donation: {
            id: '6b8b96e4-0000-0000-0000-000000000002',
            name: 'Hot Meals',
            unit: 'plates',
            donorName: 'Bistro Nine',
            location: { lat: 22.55, lng: 88.36, address: 'Park St' },
          } as any,
        },
        {
          id: 'dddd2222-0000-0000-0000-000000000003',
          donationId: '7c9c07f5-0000-0000-0000-000000000003',
          ngoId: 'ngo-1',
          quantity: 5,
          status: 'CANCELLED',
          claimedAt: new Date(),
          donation: {
            id: '7c9c07f5-0000-0000-0000-000000000003',
            name: 'Fruit Crates',
            unit: 'kg',
            donorName: 'Fresh Orchards',
            location: { lat: 0, lng: 0, address: '' },
          } as any,
        },
      ],
      meta: { total: 3, page: 1, limit: 100, totalPages: 1 },
    });

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));

    render(
      <MemoryRouter>
        <NGODashboard />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Awaiting Pickup')).toBeTruthy();
      expect(screen.getByText('Waiting for Delivery')).toBeTruthy();
      expect(screen.getByText('Cancelled')).toBeTruthy();
    });

    // Coordinates fallback instead of "Unknown Location" when reverse geocoding unavailable
    expect(screen.queryByText(/Unknown Location/i)).toBeNull();
    expect(screen.getByText(/Coordinates: 22\.52431, 88\.34166/)).toBeTruthy();

    // Consistent IDs across NGO cards
    expect(screen.getByText('Claim #fbb05c78')).toBeTruthy();
    expect(screen.getAllByText('Donation ID: 5a9a85d3').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Claim #cccc1111')).toBeTruthy();
    expect(screen.getByText('Donation ID: 6b8b96e4')).toBeTruthy();

    vi.unstubAllGlobals();
  });

  it('PickupLocationDisplay uses reverse geocoding when coords exist without address, and falls back to not provided when empty', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        display_name: '15 Park Street, Kolkata, 700016',
        address: {
          road: '15 Park Street',
          city: 'Kolkata',
          postcode: '700016',
        },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <div>
        <PickupLocationDisplay address="" latitude={22.5512} longitude={88.3534} />
        <PickupLocationDisplay address="" latitude={null} longitude={null} />
      </div>,
    );

    await waitFor(() => {
      expect(screen.getByText('15 Park Street, Kolkata, 700016')).toBeTruthy();
    });
    expect(screen.getByText('Pickup location not provided')).toBeTruthy();
    expect(screen.queryByText(/Unknown Location/i)).toBeNull();

    vi.unstubAllGlobals();
  });

  it('allows Donor to cancel an unpicked listing and hides Cancel Listing once a claim is PICKED_UP', async () => {
    localStorage.setItem(
      'user',
      JSON.stringify({ id: 'donor-1', name: 'Asha Donor', role: 'DONOR' }),
    );

    vi.mocked(getMyDonations).mockResolvedValue({
      data: [
        {
          id: 'don-unpicked-1',
          name: 'Unpicked Biryani',
          foodType: 'cooked',
          quantity: '25',
          claimedQuantity: 10,
          remainingQuantity: 15,
          unit: 'kg',
          donorId: 'donor-1',
          donorName: 'Asha Donor',
          donorTrustScore: 4.9,
          address: 'Sector 2',
          latitude: 22.55,
          longitude: 88.35,
          location: { lat: 22.55, lng: 88.35, address: 'Sector 2' },
          hygiene: { keptCovered: true, containerClean: true },
          preparationTime: new Date(),
          expiryTime: new Date(Date.now() + 4 * 3600000),
          createdAt: new Date(),
          status: 'PARTIALLY_CLAIMED',
          claims: [
            {
              id: 'claim-1',
              donationId: 'don-unpicked-1',
              ngoId: 'ngo-1',
              quantity: 10,
              status: 'CLAIMED',
              claimedAt: new Date(),
            } as any,
          ],
          imageUrls: [],
        },
        {
          id: 'don-picked-2',
          name: 'In-Transit Curries',
          foodType: 'cooked',
          quantity: '15',
          claimedQuantity: 15,
          remainingQuantity: 0,
          unit: 'kg',
          donorId: 'donor-1',
          donorName: 'Asha Donor',
          donorTrustScore: 4.9,
          address: 'Sector 4',
          latitude: 22.56,
          longitude: 88.36,
          location: { lat: 22.56, lng: 88.36, address: 'Sector 4' },
          hygiene: { keptCovered: true, containerClean: true },
          preparationTime: new Date(),
          expiryTime: new Date(Date.now() + 4 * 3600000),
          createdAt: new Date(),
          status: 'FULLY_CLAIMED',
          claims: [
            {
              id: 'claim-2',
              donationId: 'don-picked-2',
              ngoId: 'ngo-2',
              quantity: 15,
              status: 'PICKED_UP',
              claimedAt: new Date(),
            } as any,
          ],
          imageUrls: [],
        },
      ],
      meta: { total: 2, page: 1, limit: 100, totalPages: 1 },
    });

    vi.mocked(cancelDonation).mockResolvedValue({
      id: 'don-unpicked-1',
      status: 'CANCELLED',
    } as any);

    render(
      <MemoryRouter>
        <DonorHome />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Unpicked Biryani')).toBeTruthy();
      expect(screen.getByText('In-Transit Curries')).toBeTruthy();
    });

    // Exactly 1 Cancel Listing button (only for unpicked listing, NOT In-Transit Curries)
    const cancelBtns = screen.getAllByRole('button', { name: /cancel listing/i });
    expect(cancelBtns).toHaveLength(1);

    fireEvent.click(cancelBtns[0]);
    const confirmBtn = screen.getByRole('button', { name: /confirm cancel/i });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(cancelDonation).toHaveBeenCalledWith('don-unpicked-1');
    });
  });
});
