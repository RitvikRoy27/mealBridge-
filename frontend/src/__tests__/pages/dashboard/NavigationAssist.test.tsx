/* eslint-disable @typescript-eslint/no-explicit-any */
import { render, screen, waitFor } from '@testing-library/react';
import NavigationAssist from '../../../pages/dashboard/NavigationAssist';
import { getMyDeliveries } from '../../../services/api';

describe('NavigationAssist', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  it('renders title and shows empty state when no active routes exist', async () => {
    vi.mocked(getMyDeliveries).mockResolvedValue([]);

    render(<NavigationAssist />);

    expect(screen.getByText('Navigation Assist')).toBeTruthy();

    await waitFor(() => {
      expect(screen.getByText('No active pickups or deliveries')).toBeTruthy();
    });
  });

  it('shows Stage A pickup destination for CLAIMED claims and Stage B NGO destination for PICKED_UP claims while excluding DELIVERED', async () => {
    vi.mocked(getMyDeliveries).mockResolvedValue([
      {
        id: '11111111-aaaa-bbbb-cccc-111111111111',
        claimId: 'aaaaaaaa-1111-2222-3333-aaaaaaaaaaaa',
        name: 'Warm Rice Packs',
        foodType: 'cooked',
        status: 'CLAIMED',
        quantity: '15',
        unit: 'kg',
        donorName: 'Annapurna Kitchen',
        address: '42 Park Street, Kolkata',
        latitude: 22.55,
        longitude: 88.35,
        location: { address: '42 Park Street, Kolkata', lat: 22.55, lng: 88.35 },
        ngo: {
          id: 'ngo-1',
          name: 'Hope Shelter',
          organizationName: 'Hope Shelter Trust',
          address: '10 Salt Lake Sector V',
          latitude: 22.57,
          longitude: 88.43,
        },
        hygiene: { keptCovered: true, containerClean: true },
        preparationTime: new Date(),
        expiryTime: new Date(Date.now() + 3600000),
        createdAt: new Date().toISOString(),
        claimedById: 'ngo-1',
        volunteerId: 'vol-1',
        donorTrustScore: 4.8,
        imageUrls: [],
      },
      {
        id: '22222222-bbbb-cccc-dddd-222222222222',
        claimId: 'bbbbbbbb-1111-2222-3333-bbbbbbbbbbbb',
        name: 'Artisan Bread Loaves',
        foodType: 'bakery',
        status: 'PICKED_UP',
        quantity: '8',
        unit: 'boxes',
        donorName: 'Sunrise Bakery',
        address: '5 Camac Street',
        latitude: 22.54,
        longitude: 88.35,
        location: { address: '5 Camac Street', lat: 22.54, lng: 88.35 },
        ngo: {
          id: 'ngo-2',
          name: 'Seva Foundation',
          organizationName: 'Seva Care Center',
          address: '88 Ballygunge Place',
          latitude: 22.52,
          longitude: 88.36,
        },
        hygiene: { keptCovered: true, containerClean: true },
        preparationTime: new Date(),
        expiryTime: new Date(Date.now() + 3600000),
        createdAt: new Date().toISOString(),
        claimedById: 'ngo-2',
        volunteerId: 'vol-1',
        donorTrustScore: 4.9,
        imageUrls: [],
      },
      {
        id: '33333333-cccc-dddd-eeee-333333333333',
        claimId: 'cccccccc-1111-2222-3333-cccccccccccc',
        name: 'Completed Salad Bowls',
        foodType: 'produce',
        status: 'DELIVERED',
        quantity: '5',
        unit: 'kg',
        donorName: 'Green Deli',
        address: 'Old Lane',
        latitude: 22.51,
        longitude: 88.33,
        location: { address: 'Old Lane', lat: 22.51, lng: 88.33 },
        hygiene: { keptCovered: true, containerClean: true },
        preparationTime: new Date(),
        expiryTime: new Date(Date.now() + 3600000),
        createdAt: new Date().toISOString(),
        claimedById: 'ngo-3',
        volunteerId: 'vol-1',
        donorTrustScore: 4.5,
        imageUrls: [],
      },
    ] as any);

    render(<NavigationAssist />);

    await waitFor(() => {
      expect(screen.getByText('Warm Rice Packs')).toBeTruthy();
      expect(screen.getByText('Artisan Bread Loaves')).toBeTruthy();
    });

    // Stage A assertions (CLAIMED -> donor pickup)
    expect(screen.getByText('Awaiting Pickup')).toBeTruthy();
    expect(screen.getByText(/42 Park Street, Kolkata/)).toBeTruthy();
    const pickupLink = screen.getByRole('link', { name: /navigate to pickup/i });
    expect(pickupLink.getAttribute('href')).toContain('destination=22.55,88.35');
    expect(screen.getByText('Donation ID: 11111111')).toBeTruthy();
    expect(screen.getByText('Claim ID: aaaaaaaa')).toBeTruthy();

    // Stage B assertions (PICKED_UP -> NGO delivery destination)
    expect(screen.getByText('In Transit')).toBeTruthy();
    expect(screen.getByText(/88 Ballygunge Place/)).toBeTruthy();
    const deliveryLink = screen.getByRole('link', { name: /navigate to ngo/i });
    expect(deliveryLink.getAttribute('href')).toContain('destination=22.52,88.36');
    expect(screen.getByText('Donation ID: 22222222')).toBeTruthy();
    expect(screen.getByText('Claim ID: bbbbbbbb')).toBeTruthy();

    // Delivered item excluded from active navigation
    expect(screen.queryByText('Completed Salad Bowls')).toBeNull();
  });
});
