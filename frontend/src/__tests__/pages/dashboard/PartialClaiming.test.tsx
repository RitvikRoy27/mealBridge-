/* eslint-disable @typescript-eslint/no-explicit-any */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import NGODashboard from '../../../pages/dashboard/NGODashboard';
import DonorHome from '../../../pages/dashboard/DonorHome';
import {
  getDonations,
  claimDonation,
  getMyClaims,
  cancelClaim,
  getMyDonations,
} from '../../../services/api';
import { toast } from 'sonner';

vi.mock('react-router-dom', () => ({
  Link: ({ to, children }: any) => <a href={to}>{children}</a>,
  useNavigate: () => vi.fn(),
}));

vi.mock('../../../services/api', () => ({
  getDonations: vi.fn(),
  claimDonation: vi.fn(),
  getMyClaims: vi.fn(),
  cancelClaim: vi.fn(),
  getMyDonations: vi.fn(),
}));

describe('Phase 4 Partial Claiming Dashboards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('allows verified NGO to submit a partial quantity claim and cancel an unpicked claim', async () => {
    localStorage.setItem(
      'user',
      JSON.stringify({
        id: 'ngo-1',
        name: 'Helping Hands',
        organizationName: 'Helping Hands',
        role: 'NGO',
        isVerified: true,
      }),
    );

    vi.mocked(getDonations).mockResolvedValue([
      {
        id: 'don-100',
        name: 'Warm Khichdi',
        foodType: 'cooked',
        quantity: '100',
        claimedQuantity: 40,
        remainingQuantity: 60,
        unit: 'kg',
        donorId: 'donor-1',
        donorName: 'Annapurna Kitchen',
        donorTrustScore: 4.9,
        address: '42 Link Rd',
        latitude: 12.9,
        longitude: 77.6,
        location: { lat: 12.9, lng: 77.6, address: '42 Link Rd' },
        hygiene: { keptCovered: true, containerClean: true },
        preparationTime: new Date(),
        expiryTime: new Date(Date.now() + 4 * 3600_000),
        createdAt: new Date(),
        status: 'PARTIALLY_CLAIMED',
        imageUrls: [],
      },
    ]);
    vi.mocked(getMyClaims).mockResolvedValue({
      data: [
        {
          id: 'claim-ngo-1',
          donationId: 'don-100',
          ngoId: 'ngo-1',
          quantity: 25,
          status: 'CLAIMED',
          claimedAt: new Date(),
          donation: {
            id: 'don-100',
            name: 'Warm Khichdi',
            foodType: 'cooked',
            quantity: '100',
            unit: 'kg',
            donorId: 'donor-1',
            donorName: 'Annapurna Kitchen',
            donorTrustScore: 4.9,
            address: '42 Link Rd',
            latitude: 12.9,
            longitude: 77.6,
            location: { lat: 12.9, lng: 77.6, address: '42 Link Rd' },
            hygiene: { keptCovered: true, containerClean: true },
            preparationTime: new Date(),
            expiryTime: new Date(Date.now() + 4 * 3600_000),
            createdAt: new Date(),
            status: 'PARTIALLY_CLAIMED',
            imageUrls: [],
          },
        },
      ],
      meta: { total: 1, page: 1, limit: 100, totalPages: 1 },
    });
    vi.mocked(claimDonation).mockResolvedValue({ id: 'claim-new' } as any);
    vi.mocked(cancelClaim).mockResolvedValue({ status: 'CANCELLED' } as any);

    render(<NGODashboard />);

    await waitFor(() => {
      expect(screen.getByText('60 kg available')).toBeTruthy();
      expect(screen.getByText(/40 \/ 100 kg claimed/)).toBeTruthy();
    });

    const qtyInput = screen.getByLabelText('Claim quantity for Warm Khichdi');
    fireEvent.change(qtyInput, { target: { value: '25' } });
    fireEvent.click(screen.getByRole('button', { name: 'claimThisFood' }));

    await waitFor(() => {
      expect(claimDonation).toHaveBeenCalledWith('don-100', { quantity: 25 });
      expect(toast.success).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Cancel Claim' }));
    await waitFor(() => {
      expect(cancelClaim).toHaveBeenCalledWith('claim-ngo-1');
    });
  });

  it('displays donated, claimed, remaining quantities and multi-NGO claims on DonorHome', async () => {
    localStorage.setItem(
      'user',
      JSON.stringify({
        id: 'donor-1',
        name: 'Annapurna Kitchen',
        role: 'DONOR',
      }),
    );

    vi.mocked(getMyDonations).mockResolvedValue({
      data: [
        {
          id: 'don-split',
          name: 'Fruit Crates',
          foodType: 'fruits',
          quantity: '100',
          claimedQuantity: 70,
          remainingQuantity: 30,
          deliveredQuantity: 30,
          unit: 'kg',
          donorId: 'donor-1',
          donorName: 'Annapurna Kitchen',
          donorTrustScore: 5,
          address: '42 Link Rd',
          latitude: 12.9,
          longitude: 77.6,
          location: { lat: 12.9, lng: 77.6, address: '42 Link Rd' },
          hygiene: { keptCovered: true, containerClean: true },
          preparationTime: new Date(),
          expiryTime: new Date(Date.now() + 4 * 3600_000),
          createdAt: new Date(),
          status: 'PARTIALLY_DELIVERED',
          imageUrls: [],
          claims: [
            {
              id: 'c1',
              donationId: 'don-split',
              ngoId: 'ngo-a',
              quantity: 30,
              status: 'DELIVERED',
              claimedAt: new Date(),
              ngo: { organizationName: 'NGO Alpha' },
            },
            {
              id: 'c2',
              donationId: 'don-split',
              ngoId: 'ngo-b',
              quantity: 40,
              status: 'CLAIMED',
              claimedAt: new Date(),
              ngo: { organizationName: 'NGO Beta' },
            },
          ],
        },
      ],
      meta: { total: 1, page: 1, limit: 100, totalPages: 1 },
    });

    render(<DonorHome />);

    await waitFor(() => {
      expect(screen.getByText(/Claimed: 70 · Remaining: 30 kg/)).toBeTruthy();
      expect(screen.getByText(/NGO Alpha · 30 kg/)).toBeTruthy();
      expect(screen.getByText(/NGO Beta · 40 kg/)).toBeTruthy();
    });
  });
});
