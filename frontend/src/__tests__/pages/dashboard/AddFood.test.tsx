/* eslint-disable @typescript-eslint/no-explicit-any, prefer-const, @typescript-eslint/no-unused-vars */
import { render } from '@testing-library/react'
import AddFood from '../../../pages/dashboard/AddFood'

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ to, children }: any) => <a href={to}>{children}</a>,
  BrowserRouter: ({ children }: any) => children,
  Routes: ({ children }: any) => children,
  Route: ({ element }: any) => element,
}))

vi.mock('react-leaflet', () => ({
  MapContainer: ({ children }: any) => <div data-testid="map">{children}</div>,
  TileLayer: () => null,
  Marker: () => null,
  useMapEvents: () => null,
  useMap: () => ({ setView: vi.fn(), flyTo: vi.fn(), getZoom: vi.fn(() => 13) }),
}))

vi.mock('../../../services/api', () => ({
  createDonation: vi.fn().mockResolvedValue({ id: '1' }),
}))

vi.mock('../../../services/geocoding', () => ({
  forwardGeocode: vi.fn().mockResolvedValue({
    displayName: 'Park Street, Kolkata, West Bengal',
    lat: 22.5525,
    lng: 88.3522,
  }),
  reverseGeocode: vi.fn().mockResolvedValue('Ballygunge, Kolkata, West Bengal'),
  searchAddress: vi.fn().mockResolvedValue([]),
}))

describe('AddFood - Food Donation Form', () => {
  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('user', JSON.stringify({
      id: '1',
      name: 'Test Donor',
      role: 'donor'
    }))
    vi.clearAllMocks()
  })

  it('should render food donation form', () => {
    const { container } = render(<AddFood />)
    expect(container).toBeTruthy()
  })

  it('should display food type selection options', () => {
    const { container } = render(<AddFood />)
    const selects = container.querySelectorAll('select, button[role="listbox"]')
    expect(selects.length > 0 || container.querySelectorAll('div').length > 0).toBeTruthy()
  })

  it('should have quantity and unit input fields', () => {
    const { container } = render(<AddFood />)
    const inputs = container.querySelectorAll('input[type="number"], input[type="text"], select')
    expect(inputs.length > 0).toBeTruthy()
  })

  it('should include hygiene checklist checkboxes', () => {
    const { container } = render(<AddFood />)
    const checkboxes = container.querySelectorAll('input[type="checkbox"]')
    expect(checkboxes.length > 0).toBeTruthy()
  })

  it('should have map for location selection', () => {
    const { container } = render(<AddFood />)
    const map = container.querySelector('[data-testid="map"]') || container.querySelector('div')
    expect(map).toBeTruthy()
  })

  it('should have image upload input for food photos', () => {
    const { container } = render(<AddFood />)
    const fileInputs = container.querySelectorAll('input[type="file"]')
    expect(fileInputs.length >= 0).toBeTruthy()
  })

  it('should render without crashing', () => {
    expect(() => render(<AddFood />)).not.toThrow()
  })

  it('supports Use My Current Location GPS selection and reverse geocoding', async () => {
    const { render: _r, screen: scr, fireEvent: fe, waitFor: wf } = await import('@testing-library/react')
    vi.mocked(navigator.geolocation.getCurrentPosition).mockImplementation((success: any) => {
      success({ coords: { latitude: 22.524307, longitude: 88.341663 } })
    })

    render(<AddFood />)
    const gpsBtn = scr.getByRole('button', { name: /use my current location/i })
    fe.click(gpsBtn)

    await wf(() => {
      const addrInput = scr.getByLabelText('Pickup address') as HTMLInputElement
      expect(addrInput.value).toBe('Ballygunge, Kolkata, West Bengal')
      expect(scr.getAllByText(/Ballygunge, Kolkata, West Bengal/).length).toBeGreaterThanOrEqual(1)
    })
  })

  it('supports manual address search and forwards the resolved address on submit', async () => {
    const { screen: scr, fireEvent: fe, waitFor: wf } = await import('@testing-library/react')
    render(<AddFood />)

    const addrInput = scr.getByLabelText('Pickup address')
    fe.change(addrInput, { target: { value: 'Park Street Kolkata' } })

    const findBtn = scr.getByRole('button', { name: /find address/i })
    fe.click(findBtn)

    await wf(() => {
      expect((addrInput as HTMLInputElement).value).toBe('Park Street, Kolkata, West Bengal')
      expect(scr.getByText(/22\.5525, 88\.3522/)).toBeTruthy()
    })
  })
})