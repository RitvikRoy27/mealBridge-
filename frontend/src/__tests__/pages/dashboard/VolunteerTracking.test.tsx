/* eslint-disable @typescript-eslint/no-explicit-any */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, Link } from 'react-router-dom';
import VolunteerTracking from '../../../pages/dashboard/VolunteerTracking';
import { LiveTrackingProvider } from '../../../contexts/LiveTrackingContext';
import { getMyDeliveries } from '../../../services/api';
import { socketService } from '../../../services/socket';

const ACTIVE_DELIVERY = {
  id: '5a9a85d3-1111-2222-3333-444444444444',
  claimId: 'fbb05c78-aaaa-bbbb-cccc-555555555555',
  name: 'Fresh Curry Tray',
  foodType: 'cooked',
  status: 'PICKED_UP',
  quantity: '10',
  unit: 'kg',
  donorName: 'Annapurna Kitchen',
  address: '12 Park St',
  latitude: 22.55,
  longitude: 88.35,
  location: { lat: 22.55, lng: 88.35, address: '12 Park St' },
  ngo: { id: 'ngo-1', name: 'Hope NGO', organizationName: 'Hope Trust' },
  hygiene: { keptCovered: true, containerClean: true },
  preparationTime: new Date(),
  expiryTime: new Date(Date.now() + 3600000),
  createdAt: new Date().toISOString(),
  claimedById: 'ngo-1',
  volunteerId: 'v1',
  donorTrustScore: 4.9,
  imageUrls: [],
};

describe('VolunteerTracking & Persistent Live Location Sharing', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('token', 'vol-jwt-token');
    localStorage.setItem(
      'user',
      JSON.stringify({ id: 'v1', name: 'Test Volunteer', role: 'VOLUNTEER' }),
    );
    vi.clearAllMocks();
    vi.mocked(socketService.isConnected).mockReturnValue(true);
    vi.mocked(getMyDeliveries).mockResolvedValue([ACTIVE_DELIVERY as any]);
  });

  it('renders live tracking panel and shows empty delivery message when no assignments exist', async () => {
    vi.mocked(getMyDeliveries).mockResolvedValue([]);

    render(
      <LiveTrackingProvider>
        <VolunteerTracking />
      </LiveTrackingProvider>,
    );

    expect(screen.getByText('Live Location Sharing')).toBeTruthy();

    await waitFor(() => {
      expect(
        screen.getByText(/No active assigned pickups or deliveries/i),
      ).toBeTruthy();
    });
  });

  it('starts a single geolocation watcher that persists across internal dashboard route changes until Stop Sharing', async () => {
    const watchCallbacks: Array<(pos: any) => void> = [];
    vi.mocked(navigator.geolocation.watchPosition).mockImplementation(((cb: any) => {
      watchCallbacks.push(cb);
      cb({ coords: { latitude: 22.5243, longitude: 88.3416 } });
      return 77;
    }) as any);

    render(
      <MemoryRouter initialEntries={['/dashboard/location']}>
        <LiveTrackingProvider>
          <nav>
            <Link to="/dashboard/location">Go Live Tracking</Link>
            <Link to="/dashboard/missions">Go Missions</Link>
            <Link to="/dashboard/navigation">Go Navigation</Link>
          </nav>
          <Routes>
            <Route path="/dashboard/location" element={<VolunteerTracking />} />
            <Route path="/dashboard/missions" element={<div>Missions Screen</div>} />
            <Route path="/dashboard/navigation" element={<div>Navigation Screen</div>} />
          </Routes>
        </LiveTrackingProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Fresh Curry Tray')).toBeTruthy();
      expect(screen.getByText('Donation ID: 5a9a85d3')).toBeTruthy();
      expect(screen.getByText('Claim ID: fbb05c78')).toBeTruthy();
    });

    const startBtn = screen.getByRole('button', { name: /start sharing/i });
    fireEvent.click(startBtn);

    await waitFor(() => {
      expect(screen.getByText('Live Sharing Active')).toBeTruthy();
      expect(navigator.geolocation.watchPosition).toHaveBeenCalledTimes(1);
      expect(socketService.emitVolunteerLocation).toHaveBeenCalledWith(
        expect.objectContaining({
          donationId: ACTIVE_DELIVERY.id,
          claimId: ACTIVE_DELIVERY.claimId,
          lat: 22.5243,
          lng: 88.3416,
        }),
      );
    });

    // Navigate away from VolunteerTracking -> Missions -> Navigation
    fireEvent.click(screen.getByRole('link', { name: 'Go Missions' }));
    await waitFor(() => {
      expect(screen.getByText('Missions Screen')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('link', { name: 'Go Navigation' }));
    await waitFor(() => {
      expect(screen.getByText('Navigation Screen')).toBeTruthy();
    });

    // Watcher MUST NOT have been cleared during navigation!
    expect(navigator.geolocation.clearWatch).not.toHaveBeenCalled();

    // New GPS reading still arrives while on another dashboard route
    watchCallbacks[0]?.({ coords: { latitude: 22.5301, longitude: 88.3502 } });
    expect(socketService.emitVolunteerLocation).toHaveBeenLastCalledWith(
      expect.objectContaining({
        donationId: ACTIVE_DELIVERY.id,
        claimId: ACTIVE_DELIVERY.claimId,
        lat: 22.5301,
        lng: 88.3502,
      }),
    );

    // Return to Live Tracking: state & coordinates remain active with no duplicate watcher
    fireEvent.click(screen.getByRole('link', { name: 'Go Live Tracking' }));
    await waitFor(() => {
      expect(screen.getByText('Live Sharing Active')).toBeTruthy();
      expect(navigator.geolocation.watchPosition).toHaveBeenCalledTimes(1);
    });

    // Explicit Stop Sharing clears watcher
    fireEvent.click(screen.getByRole('button', { name: /stop sharing/i }));
    await waitFor(() => {
      expect(navigator.geolocation.clearWatch).toHaveBeenCalledWith(77);
      expect(screen.getByText('Location Sharing Inactive')).toBeTruthy();
    });
  });

  it('automatically stops active tracking when remaining active deliveries drop to zero', async () => {
    vi.mocked(navigator.geolocation.watchPosition).mockImplementation(((cb: any) => {
      cb({ coords: { latitude: 22.52, longitude: 88.34 } });
      return 88;
    }) as any);

    render(
      <LiveTrackingProvider>
        <VolunteerTracking />
      </LiveTrackingProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Fresh Curry Tray')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /start sharing/i }));
    await waitFor(() => {
      expect(screen.getByText('Live Sharing Active')).toBeTruthy();
    });

    // Simulate claim completion removing active deliveries + realtime event arriving
    vi.mocked(getMyDeliveries).mockResolvedValue([]);
    const claimedCallback = vi.mocked(socketService.onDonationClaimed).mock.calls[0]?.[0];
    claimedCallback?.({ donationId: ACTIVE_DELIVERY.id, status: 'DELIVERED' });

    await waitFor(() => {
      expect(navigator.geolocation.clearWatch).toHaveBeenCalledWith(88);
      expect(screen.getByText('Location Sharing Inactive')).toBeTruthy();
    });
  });
});
