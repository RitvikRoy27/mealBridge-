/* eslint-disable @typescript-eslint/no-explicit-any */
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import NGODashboard from '../../pages/dashboard/NGODashboard';
import { getDonations, claimDonation } from '../../services/api';

vi.mock('react-router-dom', () => ({
    Link: ({ to, children }: any) => <a href={to}>{children}</a>,
    useNavigate: () => vi.fn(),
    BrowserRouter: ({ children }: any) => children,
    Routes: ({ children }: any) => children,
    Route: ({ element }: any) => element,
}));

vi.mock('../../services/api', () => ({
    getDonations: vi.fn(),
    claimDonation: vi.fn(),
}));

vi.mock('react-leaflet', () => ({
    MapContainer: ({ children }: any) => <div data-testid="map-container">{children}</div>,
    TileLayer: () => <div />,
    Marker: () => <div />,
    Polyline: () => <div />,
    useMap: () => ({ flyTo: vi.fn() }),
}));

describe('ClaimDonation UI Flows', () => {
    beforeEach(() => {
        localStorage.clear();
        localStorage.setItem(
            'user',
            JSON.stringify({ id: 'ngo-1', name: 'NGO Org', role: 'ngo', isVerified: true })
        );
        vi.clearAllMocks();
    });

    it('When user clicks "Claim Donation", item is removed and state updates to "Claimed"', async () => {
        const freshPayload = {
            id: 'don-1',
            name: 'Fresh Veggies',
            foodType: 'raw',
            status: 'AVAILABLE',
            quantity: 10,
            unit: 'kg',
            donorName: 'Farm Fresh',
            preparationTime: new Date().toISOString(),
            expiryTime: new Date(Date.now() + 86400000).toISOString(),
        };

        // First API call renders an available item
        (getDonations as any).mockResolvedValueOnce([freshPayload]);

        render(<NGODashboard />);

        // Ensures component loaded
        await waitFor(() => {
            expect(screen.getByText('Fresh Veggies')).toBeInTheDocument();
        });

        // 1. Click "viewDetails" to open the detail modal housing the modal claim button & quantity selector
        const viewDetailsButtons = screen.getAllByText('viewDetails');
        fireEvent.click(viewDetailsButtons[0]);

        // Ensure the modal actually opened up displaying the claim button
        const dialog = await screen.findByRole('dialog');
        const modalClaimBtn = within(dialog).getByRole('button', { name: 'claimThisFood' });
        expect(modalClaimBtn).toBeInTheDocument();

        // Setup backend to return the item as CLAIMED for this NGO on refresh
        (getDonations as any).mockResolvedValueOnce([
            { ...freshPayload, status: 'CLAIMED', claimedById: 'ngo-1' },
        ]);
        (claimDonation as any).mockResolvedValueOnce({ success: true });

        // 2. Click "Claim Donation" inside the modal
        fireEvent.click(modalClaimBtn);

        await waitFor(() => {
            expect(claimDonation).toHaveBeenCalledWith('don-1', { quantity: 10 });
        });

        // 3. UI State: Verify the item leaves the available feed and renders the 'Awaiting Pickup' status pill
        await waitFor(() => {
            expect(screen.getByText('0 available')).toBeInTheDocument();
            expect(screen.getByText('Awaiting Pickup')).toBeInTheDocument();
        });
    });
});
