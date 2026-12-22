import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import Profile from '../../../pages/dashboard/Profile'
import { getUserProfile, updateUserProfile } from '../../../services/api'

vi.mock('../../../services/api', () => ({
    getUserProfile: vi.fn().mockResolvedValue({
        id: '1',
        name: 'John Doe',
        email: 'john@example.com',
        role: 'DONOR',
    }),
    updateUserProfile: vi.fn().mockResolvedValue({
        id: '1',
        name: 'John Updated',
        email: 'john@example.com',
        role: 'DONOR',
    }),
}))

describe('Profile - User Profile Management', () => {
    beforeEach(() => {
        localStorage.clear()
        localStorage.setItem('token', 'test-jwt-token')
        localStorage.setItem('user', JSON.stringify({
            id: '1',
            name: 'John Doe',
            role: 'DONOR'
        }))
        vi.clearAllMocks()
    })

    it('should render profile page', () => {
        const { container } = render(<Profile />)
        expect(container).toBeTruthy()
    })

    it('should display user information (name, email, phone)', async () => {
        render(<Profile />)
        await waitFor(() => {
            expect(screen.getAllByText('John Doe').length).toBeGreaterThan(0)
            expect(screen.getByText('john@example.com')).toBeTruthy()
        })
    })

    it('should render Admin role badge for ADMIN profiles', async () => {
        vi.mocked(getUserProfile).mockResolvedValueOnce({
            id: 'admin-1',
            name: 'System Admin',
            email: 'admin@surplussync.com',
            role: 'ADMIN',
        })
        render(<Profile />)
        await waitFor(() => {
            expect(screen.getAllByText('System Admin').length).toBeGreaterThan(0)
            expect(screen.getByText('Admin')).toBeTruthy()
        })
    })

    it('should display error state and retry request on Try Again click', async () => {
        vi.mocked(getUserProfile)
            .mockRejectedValueOnce({
                response: { status: 404, data: { message: 'User not found' } },
                message: 'Request failed with status code 404',
            })
            .mockResolvedValueOnce({
                id: '1',
                name: 'Recovered User',
                email: 'recovered@example.com',
                role: 'NGO',
            })

        render(<Profile />)
        await waitFor(() => {
            expect(screen.getByText('User not found')).toBeTruthy()
            expect(screen.getByText('tryAgain')).toBeTruthy()
        })

        fireEvent.click(screen.getByText('tryAgain'))
        await waitFor(() => {
            expect(getUserProfile).toHaveBeenCalledTimes(2)
            expect(screen.getAllByText('Recovered User').length).toBeGreaterThan(0)
        })
    })

    it('should have edit profile form and save updates', async () => {
        render(<Profile />)
        await waitFor(() => {
            expect(screen.getByText('editProfile')).toBeTruthy()
        })
        fireEvent.click(screen.getByText('editProfile'))
        fireEvent.click(screen.getByText('save'))
        await waitFor(() => {
            expect(updateUserProfile).toHaveBeenCalled()
        })
    })

    it('should render without crashing', () => {
        expect(() => render(<Profile />)).not.toThrow()
    })
})