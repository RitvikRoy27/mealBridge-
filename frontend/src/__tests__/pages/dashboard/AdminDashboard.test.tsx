/* eslint-disable @typescript-eslint/no-explicit-any */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import AdminDashboard from '../../../pages/dashboard/AdminDashboard';
import { adminAPI } from '../../../services/api';
import { toast } from 'sonner';

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
}));

describe('AdminDashboard - Epic 7 User Story 1 & 2', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    // Default tab is 'notifications', so getAdminNotifications fires on mount
    vi.mocked(adminAPI.getAdminNotifications).mockResolvedValue({ data: [] } as any);
    vi.mocked(adminAPI.getPendingNGOs).mockResolvedValue({ data: [] } as any);
    vi.mocked(adminAPI.getAllUsers).mockResolvedValue({ data: [] } as any);
    vi.mocked(adminAPI.getAllDonations).mockResolvedValue({ data: [] } as any);
    vi.mocked(adminAPI.getFlaggedDonations).mockResolvedValue({ data: [] } as any);
    vi.mocked(adminAPI.getAllTickets).mockResolvedValue({ data: [] } as any);
    vi.mocked(adminAPI.blacklistDonor).mockResolvedValue({ data: { message: 'Blacklisted' } } as any);
    vi.mocked(adminAPI.unblacklistDonor).mockResolvedValue({ data: { message: 'Unblacklisted' } } as any);
    vi.mocked(adminAPI.getBlacklistHistory).mockResolvedValue({
      data: { user: { id: 'd1', isBlacklisted: false }, history: [] },
    } as any);
  });

  it('should render the admin dashboard with title and description', async () => {
    render(<AdminDashboard />);
    expect(screen.getByText('System Administration')).toBeTruthy();
    expect(screen.getByText(/Manage users, donations, and platform health/i)).toBeTruthy();
  });

  it('should render tabs including Pending NGOs, All Users, and Donations', async () => {
    render(<AdminDashboard />);
    expect(screen.getByText('Pending NGOs')).toBeTruthy();
    expect(screen.getByText('All Users')).toBeTruthy();
    expect(screen.getByText('Donations')).toBeTruthy();
  });

  it('should render Sign out button', async () => {
    render(<AdminDashboard />);
    expect(screen.getByText('Sign out')).toBeTruthy();
  });

  describe('Pending NGOs Tab (User Story 1)', () => {
    it('should fetch and display pending NGOs', async () => {
      const mockPendingNGOs = [
        {
          id: '1',
          name: 'Food Bank A',
          email: 'foodbank@example.com',
          organizationName: 'Food Bank A',
          role: 'NGO',
          isVerified: false,
          createdAt: '2026-02-20T00:00:00.000Z',
        },
      ];

      vi.mocked(adminAPI.getPendingNGOs).mockResolvedValue({ data: mockPendingNGOs } as any);

      render(<AdminDashboard />);

      fireEvent.click(screen.getByText('Pending NGOs'));

      await waitFor(() => {
        expect(adminAPI.getPendingNGOs).toHaveBeenCalled();
      });

      await waitFor(() => {
        expect(screen.getAllByText('Food Bank A').length).toBeGreaterThan(0);
        expect(screen.getByText('foodbank@example.com')).toBeTruthy();
      });
    });

    it('should call verifyNGO API when Approve button is clicked', async () => {
      const mockPendingNGOs = [
        {
          id: 'ngo-123',
          name: 'Food Bank A',
          email: 'foodbank@example.com',
          organizationName: 'Food Bank A',
          role: 'NGO',
          createdAt: '2026-02-20T00:00:00.000Z',
        },
      ];

      vi.mocked(adminAPI.getPendingNGOs).mockResolvedValue({ data: mockPendingNGOs } as any);
      vi.mocked(adminAPI.verifyNGO).mockResolvedValue({ data: { message: 'Verified' } } as any);

      render(<AdminDashboard />);

      fireEvent.click(screen.getByText('Pending NGOs'));

      await waitFor(() => {
        expect(screen.getByText('Approve')).toBeTruthy();
      });

      fireEvent.click(screen.getByText('Approve'));

      await waitFor(() => {
        expect(adminAPI.verifyNGO).toHaveBeenCalledWith('ngo-123');
        expect(toast.success).toHaveBeenCalledWith('NGO verified - email sent');
      });
    });
  });

  describe('All Users Tab (User Story 2)', () => {
    it('should fetch and display all users when switching to Users tab', async () => {
      const mockUsers = [
        {
          id: '1',
          name: 'John Donor',
          email: 'john@example.com',
          role: 'DONOR',
          isVerified: true,
          isActive: true,
          createdAt: '2026-02-20T00:00:00.000Z',
        },
      ];

      vi.mocked(adminAPI.getAllUsers).mockResolvedValue({ data: mockUsers } as any);

      render(<AdminDashboard />);

      fireEvent.click(screen.getByText('All Users'));

      await waitFor(() => {
        expect(adminAPI.getAllUsers).toHaveBeenCalled();
      });

      await waitFor(() => {
        expect(screen.getByText('John Donor')).toBeTruthy();
        expect(screen.getByText('john@example.com')).toBeTruthy();
        expect(screen.getByText('ACTIVE')).toBeTruthy();
      });
    });

    it('should display suspended status for inactive users', async () => {
      const mockUsers = [
        {
          id: '1',
          name: 'Banned User',
          email: 'banned@example.com',
          role: 'DONOR',
          isActive: false,
          createdAt: '2026-02-20T00:00:00.000Z',
        },
      ];

      vi.mocked(adminAPI.getAllUsers).mockResolvedValue({ data: mockUsers } as any);

      render(<AdminDashboard />);

      fireEvent.click(screen.getByText('All Users'));

      await waitFor(() => {
        expect(screen.getByText('Suspended')).toBeTruthy();
      });
    });

    it('should not show suspend button for ADMIN users', async () => {
      const mockUsers = [
        {
          id: 'admin-123',
          name: 'System Admin',
          email: 'admin@surplussync.com',
          role: 'ADMIN',
          isActive: true,
          createdAt: '2026-02-20T00:00:00.000Z',
        },
      ];

      vi.mocked(adminAPI.getAllUsers).mockResolvedValue({ data: mockUsers } as any);

      render(<AdminDashboard />);

      fireEvent.click(screen.getByText('All Users'));

      await waitFor(() => {
        expect(screen.getByText('System Admin')).toBeTruthy();
      });

      expect(screen.queryByText('Suspend')).toBeNull();
      expect(screen.queryByText('Restore')).toBeNull();
    });
  });

  describe('Donations Tab', () => {
    it('should fetch and display all donations when switching to Donations tab', async () => {
      const mockDonations = [
        {
          id: '1',
          name: 'Rice',
          foodType: 'packaged',
          quantity: 50,
          unit: 'kg',
          status: 'AVAILABLE',
          donor: { email: 'donor@example.com' },
          createdAt: '2026-02-20T00:00:00.000Z',
        },
      ];

      vi.mocked(adminAPI.getAllDonations).mockResolvedValue({ data: mockDonations } as any);

      render(<AdminDashboard />);

      fireEvent.click(screen.getByText('Donations'));

      await waitFor(() => {
        expect(adminAPI.getAllDonations).toHaveBeenCalled();
      });

      await waitFor(() => {
        expect(screen.getByText('Rice')).toBeTruthy();
        expect(screen.getByText('1 total')).toBeTruthy();
      });
    });

    it('should handle paginated { data, meta } donation responses and display meta.total', async () => {
      const mockDonations = [
        {
          id: 'pag-1',
          name: 'Paginated Pasta',
          foodType: 'cooked',
          quantity: 12,
          unit: 'kg',
          status: 'AVAILABLE',
          donor: { email: 'donor@example.com' },
          createdAt: '2026-02-20T00:00:00.000Z',
        },
      ];

      vi.mocked(adminAPI.getAllDonations).mockResolvedValue({
        data: {
          data: mockDonations,
          meta: { total: 42, page: 1, limit: 20, totalPages: 3 },
        },
      } as any);

      render(<AdminDashboard />);
      fireEvent.click(screen.getByText('Donations'));

      await waitFor(() => {
        expect(screen.getByText('Paginated Pasta')).toBeTruthy();
        expect(screen.getByText('42 total')).toBeTruthy();
      });
    });

    it('should open scoped donation detail modal for A and B without participant leakage and handle invalid ID errors', async () => {
      const mockDonations = [
        {
          id: 'don-a-uuid',
          name: 'Donation Alpha',
          foodType: 'cooked',
          quantity: 15,
          unit: 'kg',
          status: 'CLAIMED',
          donor: { email: 'donor-a@example.com' },
          createdAt: '2026-02-20T00:00:00.000Z',
        },
        {
          id: 'don-b-uuid',
          name: 'Donation Beta',
          foodType: 'bakery',
          quantity: 5,
          unit: 'kg',
          status: 'AVAILABLE',
          donor: { email: 'donor-b@example.com' },
          createdAt: '2026-02-20T00:00:00.000Z',
        },
      ];

      vi.mocked(adminAPI.getAllDonations).mockResolvedValue({ data: mockDonations } as any);
      vi.mocked(adminAPI.getDonationById)
        .mockResolvedValueOnce({
          data: {
            id: 'don-a-uuid',
            name: 'Donation Alpha',
            foodType: 'cooked',
            quantity: 15,
            unit: 'kg',
            status: 'CLAIMED',
            address: '101 Alpha Way',
            createdAt: '2026-02-20T00:00:00.000Z',
            expiryTime: '2026-02-21T00:00:00.000Z',
            donorName: 'Alpha Kitchen',
            donor: { name: 'Alpha Kitchen', email: 'donor-a@example.com', phone: '111-1111' },
            claimedBy: {
              name: 'NGO Lead A',
              organizationName: 'Care Org A',
              email: 'ngo-a@example.com',
              phone: '222-2222',
            },
            volunteerId: 'vol-a',
            volunteer: { name: 'Volunteer A', email: 'vol-a@example.com', phone: '333-3333' },
          },
        } as any)
        .mockResolvedValueOnce({
          data: {
            id: 'don-b-uuid',
            name: 'Donation Beta',
            foodType: 'bakery',
            quantity: 5,
            unit: 'kg',
            status: 'AVAILABLE',
            address: '202 Beta Ave',
            createdAt: '2026-02-20T00:00:00.000Z',
            expiryTime: '2026-02-21T00:00:00.000Z',
            donorName: 'Beta Bakery',
            donor: { name: 'Beta Bakery', email: 'donor-b@example.com' },
            claimedBy: null,
            volunteerId: null,
            volunteer: null,
          },
        } as any)
        .mockRejectedValueOnce({ response: { data: { message: 'Donation not found' } } });

      render(<AdminDashboard />);
      fireEvent.click(screen.getByText('Donations'));

      await waitFor(() => {
        expect(screen.getAllByText('View').length).toBe(2);
      });

      const viewButtons = screen.getAllByText('View');
      fireEvent.click(viewButtons[0]);

      await waitFor(() => {
        expect(adminAPI.getDonationById).toHaveBeenCalledWith('don-a-uuid');
        expect(screen.getByText('Donation ID: don-a-uuid')).toBeTruthy();
        expect(screen.getByText('Care Org A')).toBeTruthy();
        expect(screen.getByText('Volunteer A')).toBeTruthy();
      });

      fireEvent.click(screen.getByLabelText('Close donation details'));

      fireEvent.click(screen.getAllByText('View')[1]);
      await waitFor(() => {
        expect(adminAPI.getDonationById).toHaveBeenCalledWith('don-b-uuid');
        expect(screen.getByText('Donation ID: don-b-uuid')).toBeTruthy();
        expect(screen.getByText('Not claimed yet')).toBeTruthy();
        expect(screen.getByText('Not assigned yet')).toBeTruthy();
      });
      expect(screen.queryByText('Care Org A')).toBeNull();
      expect(screen.queryByText('Volunteer A')).toBeNull();

      fireEvent.click(screen.getByLabelText('Close donation details'));
      fireEvent.click(screen.getAllByText('View')[1]);
      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith('Donation not found');
      });
    });

    it('renders multi-NGO partial claim allocations inside DonationDetailModal', async () => {
      vi.mocked(adminAPI.getAllDonations).mockResolvedValue({
        data: {
          data: [
            {
              id: 'don-multi-uuid',
              name: 'Event Catering',
              foodType: 'cooked',
              quantity: 100,
              claimedQuantity: 70,
              unit: 'kg',
              status: 'PARTIALLY_CLAIMED',
              createdAt: '2026-02-20T00:00:00.000Z',
              donor: { email: 'donor-m@example.com' },
            },
          ],
          meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
        },
      } as any);

      vi.mocked(adminAPI.getDonationById).mockResolvedValueOnce({
        data: {
          id: 'don-multi-uuid',
          name: 'Event Catering',
          foodType: 'cooked',
          quantity: 100,
          claimedQuantity: 70,
          pickedUpQuantity: 30,
          deliveredQuantity: 0,
          remainingQuantity: 30,
          unit: 'kg',
          status: 'PARTIALLY_CLAIMED',
          address: '99 Summit St',
          createdAt: '2026-02-20T00:00:00.000Z',
          expiryTime: '2026-02-21T00:00:00.000Z',
          donorName: 'Summit Caterers',
          donor: { name: 'Summit Caterers', email: 'donor-m@example.com' },
          claims: [
            {
              id: 'claim-1111-aaaa',
              donationId: 'don-multi-uuid',
              ngoId: 'ngo-1',
              quantity: 30,
              status: 'PICKED_UP',
              claimedAt: '2026-02-20T01:00:00.000Z',
              ngo: { organizationName: 'Shelter North', name: 'North Rep' },
              volunteer: { name: 'Courier Priya', phone: '+91-900001' },
            },
            {
              id: 'claim-2222-bbbb',
              donationId: 'don-multi-uuid',
              ngoId: 'ngo-2',
              quantity: 40,
              status: 'CLAIMED',
              claimedAt: '2026-02-20T02:00:00.000Z',
              ngo: { organizationName: 'Community Kitchen', name: 'South Rep' },
              volunteer: null,
            },
          ],
        },
      } as any);

      render(<AdminDashboard />);
      fireEvent.click(screen.getByText('Donations'));

      await waitFor(() => {
        expect(screen.getByText('View')).toBeTruthy();
      });
      fireEvent.click(screen.getByText('View'));

      await waitFor(() => {
        expect(screen.getByText('NGO Claim Allocations (2)')).toBeTruthy();
        expect(screen.getByText(/Shelter North/)).toBeTruthy();
        expect(screen.getByText(/Community Kitchen/)).toBeTruthy();
        expect(screen.getByText(/Courier Priya/)).toBeTruthy();
      });
    });
  });

  describe('Error Handling', () => {
    it('should show error toast when fetching data fails', async () => {
      vi.mocked(adminAPI.getAdminNotifications).mockRejectedValue(new Error('Network error'));

      render(<AdminDashboard />);

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith('Failed to fetch data');
      });
    });
  });

  describe('Donor Blacklisting UI Workflows', () => {
    it('displays ACTIVE/BLACKLISTED donor badges, filters donors, enforces reason in confirmation modal, and shows audit history', async () => {
      vi.mocked(adminAPI.getAllUsers).mockResolvedValue({
        data: [
          {
            id: 'donor-active-1',
            name: 'Fresh Kitchen',
            email: 'fresh@donor.test',
            role: 'DONOR',
            isActive: true,
            isBlacklisted: false,
            createdAt: '2026-02-20T00:00:00.000Z',
          },
          {
            id: 'donor-bl-2',
            name: 'Flagged Caterers',
            email: 'flagged@donor.test',
            role: 'DONOR',
            isActive: true,
            isBlacklisted: true,
            blacklistReason: 'Repeated post-claim cancellations',
            blacklistedAt: '2026-02-21T10:00:00.000Z',
            createdAt: '2026-02-20T00:00:00.000Z',
          },
          {
            id: 'ngo-user-3',
            name: 'Care NGO',
            email: 'care@ngo.test',
            role: 'NGO',
            isActive: true,
            createdAt: '2026-02-20T00:00:00.000Z',
          },
        ],
      } as any);

      vi.mocked(adminAPI.getBlacklistHistory).mockResolvedValue({
        data: {
          user: {
            id: 'donor-bl-2',
            name: 'Flagged Caterers',
            email: 'flagged@donor.test',
            role: 'DONOR',
            isActive: true,
            isBlacklisted: true,
            blacklistReason: 'Repeated post-claim cancellations',
            blacklistedAt: '2026-02-21T10:00:00.000Z',
          },
          history: [
            {
              id: 'audit-1',
              donorId: 'donor-bl-2',
              adminId: 'admin-1',
              adminName: 'Root Admin',
              action: 'BLACKLISTED',
              reason: 'Repeated post-claim cancellations',
              createdAt: '2026-02-21T10:00:00.000Z',
            },
          ],
        },
      } as any);

      render(<AdminDashboard />);
      fireEvent.click(screen.getByText('All Users'));

      await waitFor(() => {
        expect(screen.getByText('Fresh Kitchen')).toBeTruthy();
        expect(screen.getByText('Flagged Caterers')).toBeTruthy();
      });

      expect(screen.getByText('ACTIVE')).toBeTruthy();
      expect(screen.getByText('BLACKLISTED')).toBeTruthy();

      // Only DONOR rows render Blacklist / Remove from Blacklist actions (NGO Care NGO does not)
      expect(screen.getAllByRole('button', { name: /^Blacklist$/i })).toHaveLength(1);
      expect(
        screen.getAllByRole('button', { name: /Remove from Blacklist/i }),
      ).toHaveLength(1);

      // Filter by Blacklisted Donors
      fireEvent.click(screen.getByRole('button', { name: 'Blacklisted Donors' }));
      expect(screen.queryByText('Fresh Kitchen')).toBeNull();
      expect(screen.getByText('Flagged Caterers')).toBeTruthy();

      // View Details & audit history
      fireEvent.click(screen.getByRole('button', { name: 'Details' }));
      await waitFor(() => {
        expect(screen.getAllByText('Repeated post-claim cancellations').length).toBeGreaterThanOrEqual(1);
        expect(screen.getByText(/By: Root Admin/)).toBeTruthy();
      });
      fireEvent.click(screen.getByLabelText('Close donor details'));

      // Switch to Active Donors filter and open Blacklist confirmation modal
      fireEvent.click(screen.getByRole('button', { name: 'Active Donors' }));
      expect(screen.getByText('Fresh Kitchen')).toBeTruthy();
      expect(screen.queryByText('Flagged Caterers')).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: /^Blacklist$/i }));
      const confirmBtn = screen.getByRole('button', { name: 'Confirm Blacklist' }) as HTMLButtonElement;
      expect(confirmBtn.disabled).toBe(true);

      fireEvent.change(screen.getByLabelText(/Policy Violation Reason/i), {
        target: { value: 'Unsafe storage conditions reported' },
      });
      expect(confirmBtn.disabled).toBe(false);
      fireEvent.click(confirmBtn);

      await waitFor(() => {
        expect(adminAPI.blacklistDonor).toHaveBeenCalledWith(
          'donor-active-1',
          'Unsafe storage conditions reported',
        );
      });
    });
  });

  describe('Admin Donations Filters & Contextual Empty States', () => {
    it('supports Processing, Delivered, Expired, Cancelled category filters on Donations tab and contextual empty states', async () => {
      vi.mocked(adminAPI.getAllDonations).mockResolvedValue({ data: [], meta: { total: 0, page: 1, limit: 20, totalPages: 0 } } as any);
      vi.mocked(adminAPI.getFlaggedDonations).mockResolvedValue({ data: [] } as any);
      vi.mocked(adminAPI.getAllTickets).mockResolvedValue({ data: [] } as any);

      render(<AdminDashboard />);

      fireEvent.click(screen.getByText('Donations'));
      await waitFor(() => {
        expect(screen.getByText('No donations found')).toBeTruthy();
      });

      fireEvent.click(screen.getByRole('button', { name: 'Processing' }));
      await waitFor(() => {
        expect(adminAPI.getAllDonations).toHaveBeenCalledWith({ category: 'PROCESSING' });
        expect(screen.getByText('No processing donations found')).toBeTruthy();
      });

      fireEvent.click(screen.getByRole('button', { name: 'Delivered' }));
      await waitFor(() => {
        expect(adminAPI.getAllDonations).toHaveBeenCalledWith({ category: 'DELIVERED' });
      });

      fireEvent.click(screen.getByRole('button', { name: 'Expired' }));
      await waitFor(() => {
        expect(adminAPI.getAllDonations).toHaveBeenCalledWith({ category: 'EXPIRED' });
      });

      fireEvent.click(screen.getByRole('button', { name: 'Cancelled' }));
      await waitFor(() => {
        expect(adminAPI.getAllDonations).toHaveBeenCalledWith({ category: 'CANCELLED' });
      });

      fireEvent.click(screen.getByText('Flagged Food'));
      await waitFor(() => {
        expect(screen.getByText('No flagged food reports')).toBeTruthy();
      });

      fireEvent.click(screen.getByText('Support Tickets'));
      await waitFor(() => {
        expect(screen.getByText('No support tickets found')).toBeTruthy();
      });
    });
  });
});
