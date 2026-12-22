import { useState, useEffect, useCallback, useRef, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { adminAPI, type DonationDetail } from '../../services/api';
import { toast } from 'sonner';
import {
  CheckCircle,
  Ban,
  Activity,
  X,
  Bell,
  Flag,
  Users,
  Package,
  ChevronDown,
  AlertTriangle,
  Clock,
  CheckCheck,
  XCircle,
  ArrowUpRight,
  RefreshCw,
  MessageSquare,
  ShieldCheck,
} from 'lucide-react';
import { OpsHeader, type OpsNavItem } from '../../components/mealbridge/OpsHeader';
import { KpiStrip, type KpiItem } from '../../components/mealbridge/KpiStrip';
import { StatusPill } from '../../components/mealbridge/StatusPill';
import { getDonationStatusTone } from '../../components/mealbridge/statusTone';
import { LoadingState, EmptyState, ErrorState } from '../../components/mealbridge/WorkspaceState';
import { PickupLocationDisplay } from '../../components/mealbridge/PickupLocationDisplay';

type AdminTab = 'notifications' | 'pending' | 'users' | 'donations' | 'flagged' | 'tickets';
type UserRoleFilter = 'ALL' | 'DONOR' | 'NGO' | 'VOLUNTEER';
type DonorBlacklistFilter = 'ALL' | 'ACTIVE_DONORS' | 'BLACKLISTED_DONORS';
type DonationCategoryFilter = 'ALL' | 'PROCESSING' | 'DELIVERED' | 'EXPIRED' | 'CANCELLED';

interface BlacklistAuditItem {
  id: string;
  donorId: string;
  adminId: string;
  adminName: string;
  action: 'BLACKLISTED' | 'UNBLACKLISTED';
  reason: string;
  createdAt: string;
}

interface DonorUserRow {
  id: string;
  name: string;
  email: string;
  role: string;
  organizationName?: string | null;
  isActive: boolean;
  isBlacklisted?: boolean;
  blacklistReason?: string | null;
  blacklistedAt?: string | null;
  unblacklistedAt?: string | null;
  createdAt: string;
}

interface AdminNotification {
  id: string;
  type: 'pending_ngo' | 'support_ticket' | 'flagged_food' | 'new_donation';
  title: string;
  message: string;
  priority: 'high' | 'medium' | 'low';
  createdAt: string;
}

interface SupportTicket {
  id: string;
  userEmail: string;
  userName: string;
  subject: string;
  description: string;
  status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED';
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  adminNote?: string;
  createdAt: string;
}

interface FlaggedItem {
  id: string;
  donationName: string;
  reportedByEmail: string;
  reason: string;
  status: 'FLAGGED' | 'APPROVED' | 'REJECTED' | 'ESCALATED';
  createdAt: string;
}

function formatDateTime(value?: string | Date | null): string {
  if (!value) return 'N/A';
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return 'N/A';
  return dt.toLocaleString();
}

function DonationDetailModal({
  donation,
  loading,
  error,
  onClose,
}: {
  donation: DonationDetail | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
}) {
  const volunteerStatusLabel =
    donation?.status === 'DELIVERED'
      ? 'Delivered'
      : donation?.status === 'PICKED_UP'
        ? 'On Delivery (Picked Up)'
        : donation?.volunteerId
          ? 'Assigned (Awaiting Pickup)'
          : 'Not assigned yet';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Donation Details"
    >
      <div className="w-full max-w-2xl bg-night-surface border border-night-border rounded-xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-night-border">
          <div className="min-w-0">
            <h3 className="font-headline text-night-text font-semibold truncate">
              {donation ? donation.name : 'Donation Details'}
            </h3>
            {donation && (
              <p className="text-xs text-night-muted mt-0.5 font-mono truncate">
                Donation ID: {donation.id}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close donation details"
            className="text-night-muted hover:text-night-text p-1 rounded-md"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {loading ? (
            <LoadingState message="Loading donation details..." />
          ) : error ? (
            <ErrorState message={error} />
          ) : !donation ? (
            <EmptyState
              title="Donation not found"
              description="Unable to display donation details."
            />
          ) : (
            <>
              {Array.isArray(donation.imageUrls) && donation.imageUrls.length > 0 && (
                <div className="bg-night-bg border border-night-border rounded-lg overflow-hidden h-48 flex items-center justify-center">
                  <img
                    src={donation.imageUrls[0]}
                    alt={donation.name}
                    className="w-full h-full object-cover"
                  />
                </div>
              )}

              {/* Donation Overview */}
              <div className="bg-night-surface-high border border-night-border rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-semibold uppercase tracking-wider text-night-muted">
                    Donation Information
                  </span>
                  <StatusPill tone={getDonationStatusTone(donation.status)}>
                    {donation.status}
                  </StatusPill>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                  <div>
                    <p className="text-xs text-night-muted">Quantity (Total / Claimed / Remaining)</p>
                    <p className="text-night-text font-medium tabular-nums">
                      {donation.quantity} {donation.unit} · Claimed: {donation.claimedQuantity ?? 0} · Remaining:{' '}
                      {donation.remainingQuantity ??
                        Math.max(0, Number(donation.quantity || 0) - Number(donation.claimedQuantity || 0))}{' '}
                      {donation.unit}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-night-muted">Delivered / Picked Up</p>
                    <p className="text-night-text font-medium tabular-nums">
                      Delivered: {donation.deliveredQuantity ?? 0} {donation.unit} · Picked Up:{' '}
                      {donation.pickedUpQuantity ?? 0} {donation.unit}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-night-muted">Food Category</p>
                    <p className="text-night-text font-medium capitalize">{donation.foodType}</p>
                  </div>
                  <div>
                    <p className="text-xs text-night-muted">Expiry</p>
                    <p className="text-night-text font-medium tabular-nums">
                      {formatDateTime(donation.expiryTime)}
                    </p>
                  </div>
                  <div className="sm:col-span-2">
                    <p className="text-xs text-night-muted">Pickup Address</p>
                    <div className="text-night-text font-medium mt-0.5">
                      <PickupLocationDisplay
                        address={donation.address || donation.location?.address || donation.donor?.address}
                        latitude={donation.latitude}
                        longitude={donation.longitude}
                      />
                    </div>
                  </div>
                </div>

                {donation.description && (
                  <div>
                    <p className="text-xs text-night-muted mb-1">Description</p>
                    <p className="text-sm text-night-text">{donation.description}</p>
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-night-border text-xs">
                  <div>
                    <p className="text-night-muted">Created</p>
                    <p className="text-night-text tabular-nums">{formatDateTime(donation.createdAt)}</p>
                  </div>
                  <div>
                    <p className="text-night-muted">Claimed</p>
                    <p className="text-night-text tabular-nums">
                      {donation.claimedAt ? formatDateTime(donation.claimedAt) : '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-night-muted">Picked Up</p>
                    <p className="text-night-text tabular-nums">
                      {donation.pickedUpAt ? formatDateTime(donation.pickedUpAt) : '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-night-muted">Delivered</p>
                    <p className="text-night-text tabular-nums">
                      {donation.deliveredAt ? formatDateTime(donation.deliveredAt) : '—'}
                    </p>
                  </div>
                </div>
              </div>

              {/* Scoped Participants */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {/* Donor */}
                <div className="bg-night-surface-high border border-night-border rounded-lg p-3.5 space-y-1.5">
                  <p className="text-xs font-semibold uppercase tracking-wider text-night-muted">
                    Donor
                  </p>
                  <p className="text-sm font-medium text-night-text">
                    {donation.donor?.organizationName || donation.donor?.name || donation.donorName}
                  </p>
                  {donation.donor?.email && (
                    <p className="text-xs text-night-muted break-all">{donation.donor.email}</p>
                  )}
                  {donation.donor?.phone && (
                    <p className="text-xs text-night-muted">{donation.donor.phone}</p>
                  )}
                </div>

                {/* Claiming NGO */}
                <div className="bg-night-surface-high border border-night-border rounded-lg p-3.5 space-y-1.5">
                  <p className="text-xs font-semibold uppercase tracking-wider text-night-muted">
                    Claiming NGO
                  </p>
                  {donation.claimedBy && typeof donation.claimedBy === 'object' ? (
                    <>
                      <p className="text-sm font-medium text-night-text">
                        {donation.claimedBy.organizationName || donation.claimedBy.name}
                      </p>
                      {donation.claimedBy.name &&
                        donation.claimedBy.organizationName &&
                        donation.claimedBy.name !== donation.claimedBy.organizationName && (
                          <p className="text-xs text-night-muted">
                            Contact: {donation.claimedBy.name}
                          </p>
                        )}
                      {donation.claimedBy.email && (
                        <p className="text-xs text-night-muted break-all">
                          {donation.claimedBy.email}
                        </p>
                      )}
                      {donation.claimedBy.phone && (
                        <p className="text-xs text-night-muted">{donation.claimedBy.phone}</p>
                      )}
                      <p className="text-xs text-emerald-bright">Claim Status: {donation.status}</p>
                    </>
                  ) : (
                    <p className="text-xs text-night-muted">Not claimed yet</p>
                  )}
                </div>

                {/* Assigned Volunteer */}
                <div className="bg-night-surface-high border border-night-border rounded-lg p-3.5 space-y-1.5">
                  <p className="text-xs font-semibold uppercase tracking-wider text-night-muted">
                    Assigned Volunteer
                  </p>
                  {donation.volunteer ? (
                    <>
                      <p className="text-sm font-medium text-night-text">
                        {donation.volunteer.name}
                      </p>
                      {donation.volunteer.email && (
                        <p className="text-xs text-night-muted break-all">
                          {donation.volunteer.email}
                        </p>
                      )}
                      {donation.volunteer.phone && (
                        <p className="text-xs text-night-muted">{donation.volunteer.phone}</p>
                      )}
                      <p className="text-xs text-emerald-bright">{volunteerStatusLabel}</p>
                    </>
                  ) : (
                    <p className="text-xs text-night-muted">Not assigned yet</p>
                  )}
                </div>
              </div>

              {/* Phase 4: Per-Donation Multi-NGO Claim Allocations */}
              {Array.isArray(donation.claims) && donation.claims.length > 0 && (
                <div className="bg-night-surface-high border border-night-border rounded-lg p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold uppercase tracking-wider text-night-muted">
                      NGO Claim Allocations ({donation.claims.length})
                    </p>
                  </div>
                  <div className="space-y-2">
                    {donation.claims.map((claim) => (
                      <div
                        key={claim.id}
                        className="bg-night-bg border border-night-border rounded-lg p-3 flex flex-col gap-1.5"
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="text-sm font-medium text-night-text">
                            {claim.ngo?.organizationName ||
                              claim.ngo?.name ||
                              `NGO ${claim.ngoId.slice(0, 8)}`}{' '}
                            · <span className="text-emerald-bright tabular-nums">{claim.quantity} {donation.unit}</span>
                          </span>
                          <StatusPill tone={getDonationStatusTone(claim.status)}>
                            {claim.status}
                          </StatusPill>
                        </div>
                        <div className="text-xs text-night-muted flex flex-wrap gap-x-4 gap-y-1">
                          <span>Claim ID: {claim.id.slice(0, 8)}</span>
                          <span>
                            Volunteer:{' '}
                            {claim.volunteer?.name
                              ? `${claim.volunteer.name}${claim.volunteer.phone ? ` (${claim.volunteer.phone})` : ''}`
                              : 'Not assigned yet'}
                          </span>
                          <span>Claimed: {formatDateTime(claim.claimedAt)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function extractList(res: unknown): unknown[] {
  const body = (res as { data: unknown })?.data;
  if (Array.isArray(body)) return body;
  if (Array.isArray((body as { data: unknown })?.data)) {
    return (body as { data: unknown[] }).data;
  }
  return [];
}

function priorityTone(priority: string) {
  if (priority === 'high' || priority === 'CRITICAL' || priority === 'HIGH') return 'danger';
  if (priority === 'medium' || priority === 'MEDIUM') return 'amber';
  return 'neutral';
}

function TicketModal({
  ticket,
  onClose,
  onUpdate,
}: {
  ticket: SupportTicket;
  onClose: () => void;
  onUpdate: () => void;
}) {
  const [adminNote, setAdminNote] = useState(ticket.adminNote || '');
  const [status, setStatus] = useState(ticket.status);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      await adminAPI.updateTicket(ticket.id, { status, adminNote });
      toast.success('Ticket updated - user notified by email if resolved');
      onUpdate();
      onClose();
    } catch {
      toast.error('Failed to update ticket');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-night-surface border border-night-border rounded-xl shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-night-border">
          <div>
            <h3 className="font-headline text-night-text font-semibold">{ticket.subject}</h3>
            <p className="text-xs text-night-muted mt-0.5">
              {ticket.userName} · {ticket.userEmail}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-night-muted hover:text-night-text p-1 rounded-md"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-5 space-y-4">
          <div className="bg-night-surface-high border border-night-border rounded-lg p-3">
            <p className="text-xs text-night-muted mb-1">Description</p>
            <p className="text-sm text-night-text">{ticket.description}</p>
          </div>
          <div className="flex gap-3">
            <div className="flex-1">
              <label className="text-xs text-night-muted mb-1.5 block">Status</label>
              <div className="relative">
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as SupportTicket['status'])}
                  className="w-full appearance-none bg-night-surface-high border border-night-border rounded-md px-3 py-2 text-sm text-night-text focus:outline-none focus:border-emerald-bright"
                >
                  <option value="OPEN">Open</option>
                  <option value="IN_PROGRESS">In Progress</option>
                  <option value="RESOLVED">Resolved</option>
                  <option value="CLOSED">Closed</option>
                </select>
                <ChevronDown className="absolute right-2 top-2.5 w-4 h-4 text-night-muted pointer-events-none" />
              </div>
            </div>
            <div className="flex-1">
              <label className="text-xs text-night-muted mb-1.5 block">Priority</label>
              <div className="bg-night-surface-high border border-night-border rounded-md px-3 py-2">
                <StatusPill tone={priorityTone(ticket.priority)}>{ticket.priority}</StatusPill>
              </div>
            </div>
          </div>
          <div>
            <label className="text-xs text-night-muted mb-1.5 block">
              Admin Note <span className="opacity-70">(emailed to user on Resolve)</span>
            </label>
            <textarea
              value={adminNote}
              onChange={(e) => setAdminNote(e.target.value)}
              rows={3}
              placeholder="Write a resolution note..."
              className="w-full bg-night-surface-high border border-night-border rounded-md px-3 py-2 text-sm text-night-text placeholder:text-night-muted focus:outline-none focus:border-emerald-bright resize-none"
            />
          </div>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={save}
              disabled={saving}
              className="flex-1 py-2.5 bg-emerald-cta hover:bg-emerald-cta-hover text-white rounded-md text-sm font-medium transition-colors disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Save & Notify User'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 bg-night-surface-high border border-night-border hover:bg-night-bg text-night-text rounded-md text-sm transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function AdminDashboard() {
  const [activeTab, setActiveTab] = useState<AdminTab>('notifications');
  const [userRoleFilter, setUserRoleFilter] = useState<UserRoleFilter>('ALL');
  const [donorBlacklistFilter, setDonorBlacklistFilter] = useState<DonorBlacklistFilter>('ALL');
  const [donationCategoryFilter, setDonationCategoryFilter] =
    useState<DonationCategoryFilter>('ALL');
  const [data, setData] = useState<unknown[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [certUrl, setCertUrl] = useState<string | null>(null);
  const [selectedTicket, setSelectedTicket] = useState<SupportTicket | null>(null);
  const [donationModalOpen, setDonationModalOpen] = useState(false);
  const [selectedDonationDetail, setSelectedDonationDetail] = useState<DonationDetail | null>(null);
  const [donationDetailLoading, setDonationDetailLoading] = useState(false);
  const [donationDetailError, setDonationDetailError] = useState<string | null>(null);
  const [blacklistTarget, setBlacklistTarget] = useState<{
    user: DonorUserRow;
    mode: 'blacklist' | 'unblacklist';
  } | null>(null);
  const [blacklistReasonInput, setBlacklistReasonInput] = useState('');
  const [blacklistSubmitting, setBlacklistSubmitting] = useState(false);
  const [userDetailsModal, setUserDetailsModal] = useState<{
    user: DonorUserRow;
    history: BlacklistAuditItem[];
    loading: boolean;
  } | null>(null);
  const donationRequestRef = useRef(0);
  const [summary, setSummary] = useState({
    pendingNgos: 0,
    totalUsers: 0,
    volunteers: 0,
    donations: 0,
    flagged: 0,
    tickets: 0,
  });
  const [recentFeed, setRecentFeed] = useState<AdminNotification[]>([]);
  const navigate = useNavigate();

  const loadSummary = useCallback(async () => {
    try {
      const [pendingRes, usersRes, donationsRes, flaggedRes, ticketsRes, notifRes] =
        await Promise.all([
          adminAPI.getPendingNGOs(),
          adminAPI.getAllUsers(),
          adminAPI.getAllDonations(),
          adminAPI.getFlaggedDonations(),
          adminAPI.getAllTickets(),
          adminAPI.getAdminNotifications(),
        ]);

      const pendingList = extractList(pendingRes);
      const usersList = extractList(usersRes) as Record<string, unknown>[];
      const donationsList = extractList(donationsRes);
      const donationsTotal =
        (donationsRes as { data?: { meta?: { total?: number } } })?.data?.meta?.total ??
        donationsList.length;
      const flaggedList = extractList(flaggedRes) as FlaggedItem[];
      const ticketsList = extractList(ticketsRes) as SupportTicket[];
      const notifs = extractList(notifRes) as AdminNotification[];

      setSummary({
        pendingNgos: pendingList.length,
        totalUsers: usersList.length,
        volunteers: usersList.filter((u) => u.role === 'VOLUNTEER').length,
        donations: donationsTotal,
        flagged: flaggedList.filter((f) => f.status === 'FLAGGED').length,
        tickets: ticketsList.filter((t) => t.status === 'OPEN' || t.status === 'IN_PROGRESS')
          .length,
      });
      setRecentFeed(notifs.slice(0, 5));
    } catch {
      // keep silent here so primary tab fetch handles user-facing errors
    }
  }, []);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      let res: unknown;
      if (activeTab === 'notifications') res = await adminAPI.getAdminNotifications();
      else if (activeTab === 'pending') res = await adminAPI.getPendingNGOs();
      else if (activeTab === 'users') res = await adminAPI.getAllUsers();
      else if (activeTab === 'donations') {
        res = await adminAPI.getAllDonations(
          donationCategoryFilter === 'ALL'
            ? undefined
            : { category: donationCategoryFilter },
        );
      } else if (activeTab === 'flagged') res = await adminAPI.getFlaggedDonations();
      else res = await adminAPI.getAllTickets();

      const list = extractList(res);
      setData(list);
      loadSummary();
    } catch {
      toast.error('Failed to fetch data');
      setError('Failed to fetch data');
      setData([]);
    } finally {
      setLoading(false);
    }
  }, [activeTab, donationCategoryFilter, loadSummary]);

  const handleViewDonation = async (id: string) => {
    const reqId = ++donationRequestRef.current;
    setSelectedDonationDetail(null);
    setDonationDetailError(null);
    setDonationModalOpen(true);
    setDonationDetailLoading(true);
    try {
      const res = await adminAPI.getDonationById(id);
      if (donationRequestRef.current !== reqId) return;
      const detail = (res?.data?.data ?? res?.data) as DonationDetail | null;
      if (!detail || !detail.id) {
        setDonationDetailError('Donation details could not be loaded.');
        return;
      }
      setSelectedDonationDetail(detail);
    } catch (err: unknown) {
      if (donationRequestRef.current !== reqId) return;
      const errorObj = err as { response?: { data?: { message?: string } }; message?: string };
      const msg =
        errorObj.response?.data?.message || errorObj.message || 'Failed to load donation details';
      setDonationDetailError(msg);
      toast.error(msg);
    } finally {
      if (donationRequestRef.current === reqId) {
        setDonationDetailLoading(false);
      }
    }
  };

  useEffect(() => {
    void Promise.resolve().then(() => fetchData());
  }, [fetchData]);

  const tabs: { key: AdminTab; label: string; icon: ReactNode }[] = [
    { key: 'notifications', label: 'Notifications', icon: <Bell className="w-4 h-4" /> },
    { key: 'pending', label: 'Pending NGOs', icon: <CheckCircle className="w-4 h-4" /> },
    { key: 'users', label: 'All Users', icon: <Users className="w-4 h-4" /> },
    { key: 'donations', label: 'Donations', icon: <Package className="w-4 h-4" /> },
    { key: 'flagged', label: 'Flagged Food', icon: <Flag className="w-4 h-4" /> },
    { key: 'tickets', label: 'Support Tickets', icon: <MessageSquare className="w-4 h-4" /> },
  ];

  const navItems: OpsNavItem[] = tabs.map((tab) => ({
    key: tab.key,
    label: tab.label,
    active: activeTab === tab.key,
    icon: tab.icon,
    onClick: () => setActiveTab(tab.key),
  }));

  const notifIcon: Record<string, ReactNode> = {
    pending_ngo: <Users className="w-4 h-4 text-emerald-bright" />,
    support_ticket: <MessageSquare className="w-4 h-4 text-amber-pill-text" />,
    flagged_food: <Flag className="w-4 h-4 text-red-300" />,
    new_donation: <Package className="w-4 h-4 text-emerald-pill-text" />,
  };

  const notifTarget: Record<string, AdminTab> = {
    pending_ngo: 'pending',
    support_ticket: 'tickets',
    flagged_food: 'flagged',
    new_donation: 'donations',
  };

  const kpiItems: KpiItem[] = [
    {
      label: 'NGO Approvals',
      value: `${summary.pendingNgos} pending`,
      valueAccent: summary.pendingNgos > 0 ? 'amber' : 'emerald',
      icon: <ShieldCheck className="w-5 h-5" />,
      iconBg: summary.pendingNgos > 0 ? 'amber-pill' : 'emerald-pill',
    },
    {
      label: 'Platform Accounts',
      value: `${summary.totalUsers} users`,
      pill: `${summary.volunteers} volunteers`,
      pillTone: 'emerald',
    },
    {
      label: 'Redistributions',
      value: `${summary.donations} total`,
      valueAccent: 'emerald',
      icon: <Package className="w-5 h-5" />,
      iconBg: 'surface-high',
    },
    {
      label: 'Open Triage Queue',
      value: `${summary.flagged + summary.tickets} items`,
      valueAccent: summary.flagged + summary.tickets > 0 ? 'amber' : 'default',
      icon: <AlertTriangle className="w-5 h-5" />,
      iconBg: 'amber-pill',
    },
  ];

  const filteredUsers =
    activeTab === 'users'
      ? (data as Record<string, unknown>[]).filter((u) => {
          if (donorBlacklistFilter === 'ACTIVE_DONORS') {
            return u.role === 'DONOR' && !u.isBlacklisted && Boolean(u.isActive);
          }
          if (donorBlacklistFilter === 'BLACKLISTED_DONORS') {
            return u.role === 'DONOR' && Boolean(u.isBlacklisted);
          }
          return userRoleFilter === 'ALL' ? true : u.role === userRoleFilter;
        })
      : [];

  const handleOpenDonorDetails = async (userRow: DonorUserRow) => {
    setUserDetailsModal({ user: userRow, history: [], loading: true });
    try {
      const res = await adminAPI.getBlacklistHistory(userRow.id);
      const payload = res?.data;
      setUserDetailsModal({
        user: (payload?.user as DonorUserRow) || userRow,
        history: Array.isArray(payload?.history) ? payload.history : [],
        loading: false,
      });
    } catch {
      setUserDetailsModal({ user: userRow, history: [], loading: false });
    }
  };

  const handleConfirmBlacklistAction = async () => {
    if (!blacklistTarget) return;
    const trimmed = blacklistReasonInput.trim();
    if (blacklistTarget.mode === 'blacklist' && trimmed.length < 5) {
      toast.error('Please enter a blacklist reason (minimum 5 characters).');
      return;
    }

    setBlacklistSubmitting(true);
    try {
      if (blacklistTarget.mode === 'blacklist') {
        const res = await adminAPI.blacklistDonor(blacklistTarget.user.id, trimmed);
        toast.success(res?.data?.message || 'Donor blacklisted successfully');
      } else {
        const res = await adminAPI.unblacklistDonor(
          blacklistTarget.user.id,
          trimmed || undefined,
        );
        toast.success(res?.data?.message || 'Donor removed from blacklist');
      }
      setBlacklistTarget(null);
      setBlacklistReasonInput('');
      await fetchData();
    } catch (err: unknown) {
      const errorObj = err as { response?: { data?: { message?: string } }; message?: string };
      toast.error(
        errorObj?.response?.data?.message ||
          errorObj?.message ||
          'Failed to update donor blacklist status',
      );
    } finally {
      setBlacklistSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-night-bg text-night-text font-body">
      <OpsHeader
        subtitle="Platform Ops"
        primaryNav={navItems}
        identityLabel="System Admin"
        identityVerified={true}
        unreadCount={summary.pendingNgos + summary.flagged + summary.tickets}
        onNotificationsClick={() => setActiveTab('notifications')}
        primaryAction={
          <button
            type="button"
            onClick={fetchData}
            title="Refresh"
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md bg-emerald-cta hover:bg-emerald-cta-hover text-white text-sm font-medium whitespace-nowrap transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        }
        onSignOut={() => {
          localStorage.removeItem('token');
          localStorage.removeItem('user');
          navigate('/login');
        }}
        signOutLabel="Sign out"
      />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-8 py-6 flex flex-col gap-6">
        {/* Compact 4-Column Status & KPI Strip */}
        <KpiStrip items={kpiItems} />

        {/* Main 12-Column Split Workspace */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left 8-Col: Active Operational Queue */}
          <section className="lg:col-span-8 flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="font-headline font-semibold text-xl text-night-text">
                  System Administration
                </h1>
                <p className="text-sm text-night-muted">
                  Manage users, donations, and platform health
                </p>
              </div>

              {activeTab === 'users' && (
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1 bg-night-surface border border-night-border rounded-lg p-1">
                    {(['ALL', 'DONOR', 'NGO', 'VOLUNTEER'] as const).map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => {
                          setDonorBlacklistFilter('ALL');
                          setUserRoleFilter(r);
                        }}
                        className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                          donorBlacklistFilter === 'ALL' && userRoleFilter === r
                            ? 'bg-night-surface-high text-night-text'
                            : 'text-night-muted hover:text-night-text'
                        }`}
                      >
                        {r === 'ALL' ? 'All Roles' : r}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1 bg-night-surface border border-night-border rounded-lg p-1">
                    {(
                      [
                        { key: 'ACTIVE_DONORS', label: 'Active Donors' },
                        { key: 'BLACKLISTED_DONORS', label: 'Blacklisted Donors' },
                      ] as const
                    ).map((df) => (
                      <button
                        key={df.key}
                        type="button"
                        onClick={() =>
                          setDonorBlacklistFilter((prev) =>
                            prev === df.key ? 'ALL' : df.key,
                          )
                        }
                        className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                          donorBlacklistFilter === df.key
                            ? 'bg-emerald-pill-bg text-emerald-pill-text'
                            : 'text-night-muted hover:text-night-text'
                        }`}
                      >
                        {df.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {activeTab === 'donations' && (
                <div className="flex flex-wrap items-center gap-1 bg-night-surface border border-night-border rounded-lg p-1">
                  {(
                    [
                      { key: 'ALL', label: 'All' },
                      { key: 'PROCESSING', label: 'Processing' },
                      { key: 'DELIVERED', label: 'Delivered' },
                      { key: 'EXPIRED', label: 'Expired' },
                      { key: 'CANCELLED', label: 'Cancelled' },
                    ] as const
                  ).map((cat) => (
                    <button
                      key={cat.key}
                      type="button"
                      onClick={() => setDonationCategoryFilter(cat.key)}
                      className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                        donationCategoryFilter === cat.key
                          ? 'bg-emerald-pill-bg text-emerald-pill-text'
                          : 'text-night-muted hover:text-night-text'
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-night-surface border border-night-border rounded-xl overflow-hidden">
              {loading ? (
                <LoadingState message="Loading…" />
              ) : error ? (
                <div className="p-4">
                  <ErrorState message={error} onRetry={() => void fetchData()} />
                </div>
              ) : (activeTab === 'users' ? filteredUsers : data).length === 0 ? (
                activeTab === 'flagged' ? (
                  <EmptyState
                    icon={<Flag className="w-8 h-8" />}
                    title="No flagged food reports"
                    description="Flagged donations awaiting moderation will appear here."
                  />
                ) : activeTab === 'tickets' ? (
                  <EmptyState
                    icon={<MessageSquare className="w-8 h-8" />}
                    title="No support tickets found"
                    description="Submitted user support tickets awaiting response will appear here."
                  />
                ) : activeTab === 'donations' ? (
                  <EmptyState
                    icon={<Package className="w-8 h-8" />}
                    title={
                      donationCategoryFilter === 'ALL'
                        ? 'No donations found'
                        : `No ${donationCategoryFilter.toLowerCase()} donations found`
                    }
                  />
                ) : (
                  <EmptyState title="No records found." />
                )
              ) : activeTab === 'notifications' ? (
                <div className="divide-y divide-night-border">
                  {(data as AdminNotification[]).map((n) => (
                    <div
                      key={n.id}
                      className="p-4 flex items-start gap-4 hover:bg-night-surface-high/60 transition-colors"
                    >
                      <div className="w-9 h-9 rounded-lg bg-night-surface-high border border-night-border flex items-center justify-center shrink-0">
                        {notifIcon[n.type]}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-0.5 flex-wrap">
                          <p className="text-night-text font-medium text-sm">{n.title}</p>
                          <StatusPill tone={priorityTone(n.priority)}>{n.priority}</StatusPill>
                        </div>
                        <p className="text-night-muted text-sm">{n.message}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab(notifTarget[n.type])}
                        className="shrink-0 text-xs text-emerald-pill-text hover:underline flex items-center gap-1"
                      >
                        <span>View</span>
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : activeTab === 'flagged' ? (
                <div className="divide-y divide-night-border">
                  {(data as FlaggedItem[]).map((item) => (
                    <div
                      key={item.id}
                      className="p-4 hover:bg-night-surface-high/60 transition-colors"
                    >
                      <div className="flex items-start justify-between gap-4 flex-wrap">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 mb-1 flex-wrap">
                            <p className="text-night-text font-medium text-sm">
                              {item.donationName}
                            </p>
                            <StatusPill tone={getDonationStatusTone(item.status)}>
                              {item.status}
                            </StatusPill>
                          </div>
                          <p className="text-night-muted text-sm">By: {item.reportedByEmail}</p>
                          <p className="text-night-text/80 text-sm mt-0.5">
                            Reason: {item.reason}
                          </p>
                          <p className="text-xs text-night-muted mt-1 flex items-center gap-1 tabular-nums">
                            <Clock className="w-3 h-3" />
                            <span>{new Date(item.createdAt).toLocaleDateString()}</span>
                          </p>
                        </div>
                        {item.status === 'FLAGGED' && (
                          <div className="flex gap-2 shrink-0 flex-wrap">
                            <button
                              type="button"
                              onClick={async () => {
                                await adminAPI.updateFlaggedDonation(item.id, {
                                  status: 'APPROVED',
                                });
                                toast.success('Approved');
                                fetchData();
                              }}
                              className="px-3 py-1.5 text-xs font-medium bg-emerald-pill-bg text-emerald-pill-text border border-night-border rounded-md hover:opacity-90 transition-opacity flex items-center gap-1"
                            >
                              <CheckCheck className="w-3 h-3" /> Approve
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await adminAPI.updateFlaggedDonation(item.id, {
                                  status: 'REJECTED',
                                });
                                toast.success('Rejected');
                                fetchData();
                              }}
                              className="px-3 py-1.5 text-xs font-medium bg-red-950/60 text-red-300 border border-red-800/50 rounded-md hover:opacity-90 transition-opacity flex items-center gap-1"
                            >
                              <XCircle className="w-3 h-3" /> Reject
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await adminAPI.updateFlaggedDonation(item.id, {
                                  status: 'ESCALATED',
                                });
                                toast.success('Escalated');
                                fetchData();
                              }}
                              className="px-3 py-1.5 text-xs font-medium bg-amber-pill-bg text-amber-pill-text border border-amber-accent/30 rounded-md hover:opacity-90 transition-opacity flex items-center gap-1"
                            >
                              <AlertTriangle className="w-3 h-3" /> Escalate
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : activeTab === 'tickets' ? (
                <div className="divide-y divide-night-border">
                  {(data as SupportTicket[]).map((ticket) => (
                    <div
                      key={ticket.id}
                      className="p-4 hover:bg-night-surface-high/60 transition-colors"
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 mb-1 flex-wrap">
                            <p className="text-night-text font-medium text-sm">
                              {ticket.subject}
                            </p>
                            <StatusPill tone={getDonationStatusTone(ticket.status)}>
                              {ticket.status.replace('_', ' ')}
                            </StatusPill>
                            <StatusPill tone={priorityTone(ticket.priority)}>
                              {ticket.priority}
                            </StatusPill>
                          </div>
                          <p className="text-night-muted text-sm">
                            {ticket.userName} · {ticket.userEmail}
                          </p>
                          <p className="text-night-muted text-sm mt-1 line-clamp-1">
                            {ticket.description}
                          </p>
                          <p className="text-xs text-night-muted mt-1 flex items-center gap-1 tabular-nums">
                            <Clock className="w-3 h-3" />
                            <span>{new Date(ticket.createdAt).toLocaleDateString()}</span>
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSelectedTicket(ticket)}
                          className="shrink-0 px-3 py-1.5 text-xs font-medium bg-night-surface-high hover:bg-night-bg text-night-text border border-night-border rounded-md transition-colors"
                        >
                          Manage
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm text-night-text">
                    <thead className="bg-night-surface-high border-b border-night-border text-night-muted text-xs uppercase tracking-wider">
                      <tr>
                        <th className="p-4 font-medium">Name / Org</th>
                        <th className="p-4 font-medium">Email</th>
                        <th className="p-4 font-medium">Date / Status</th>
                        <th className="p-4 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-night-border">
                      {((activeTab === 'users'
                        ? filteredUsers
                        : data) as Record<string, unknown>[]).map((item) => (
                        <tr
                          key={item.id as string}
                          className="hover:bg-night-surface-high/50 transition-colors"
                        >
                          <td className="p-4">
                            <div className="font-medium text-night-text">
                              {(item.name ||
                                item.organizationName ||
                                item.foodType ||
                                'N/A') as string}
                            </div>
                            <div className="text-xs text-night-muted">
                              {activeTab === 'pending'
                                ? ((item.organizationName as string) || '')
                                : activeTab === 'donations'
                                  ? `${item.quantity || ''} ${item.unit || ''} · Claimed: ${item.claimedQuantity ?? 0}${Array.isArray(item.claims) && item.claims.length > 0 ? ` (${item.claims.length} claims)` : ''}`
                                  : ((item.role as string) || '')}
                            </div>
                          </td>
                          <td className="p-4 text-night-muted">
                            {(item.email ||
                              (item.donor as Record<string, unknown>)?.email ||
                              'N/A') as string}
                          </td>
                          <td className="p-4">
                            <span className="text-night-muted tabular-nums">
                              {new Date(item.createdAt as string).toLocaleDateString()}
                            </span>
                            {activeTab === 'users' && (
                              <div className="mt-1 flex items-center gap-2 flex-wrap">
                                {item.role === 'DONOR' ? (
                                  <>
                                    <StatusPill
                                      tone={item.isBlacklisted ? 'danger' : 'emerald'}
                                    >
                                      {item.isBlacklisted ? 'BLACKLISTED' : 'ACTIVE'}
                                    </StatusPill>
                                    {!item.isActive && (
                                      <StatusPill tone="danger">Suspended</StatusPill>
                                    )}
                                  </>
                                ) : (
                                  <StatusPill tone={item.isActive ? 'emerald' : 'danger'}>
                                    {item.isActive ? 'Active' : 'Suspended'}
                                  </StatusPill>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="p-4 text-right">
                            {activeTab === 'pending' && (
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setCertUrl((item.certificateUrl as string) || null)
                                  }
                                  className="px-3 py-1.5 rounded-md border border-night-border bg-night-surface-high text-night-text hover:bg-night-bg text-xs font-medium transition-colors"
                                >
                                  Certificate
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await adminAPI.verifyNGO(item.id as string);
                                    toast.success('NGO verified - email sent');
                                    fetchData();
                                  }}
                                  className="px-3 py-1.5 rounded-md bg-emerald-cta hover:bg-emerald-cta-hover text-white inline-flex items-center gap-1 text-xs font-medium transition-colors"
                                >
                                  <CheckCircle className="w-3.5 h-3.5" />
                                  <span>Approve</span>
                                </button>
                              </div>
                            )}
                            {activeTab === 'users' && item.role !== 'ADMIN' && (
                              <div className="flex items-center justify-end gap-2 flex-wrap">
                                {item.role === 'DONOR' && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleOpenDonorDetails(item as unknown as DonorUserRow)
                                      }
                                      className="px-2.5 py-1.5 rounded-md border border-night-border bg-night-surface-high text-night-text hover:bg-night-bg text-xs font-medium transition-colors"
                                    >
                                      Details
                                    </button>
                                    {item.isBlacklisted ? (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setBlacklistReasonInput('');
                                          setBlacklistTarget({
                                            user: item as unknown as DonorUserRow,
                                            mode: 'unblacklist',
                                          });
                                        }}
                                        className="px-2.5 py-1.5 rounded-md bg-emerald-pill-bg text-emerald-pill-text border border-emerald-bright/30 hover:opacity-90 text-xs font-medium transition-opacity"
                                      >
                                        Remove from Blacklist
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setBlacklistReasonInput('');
                                          setBlacklistTarget({
                                            user: item as unknown as DonorUserRow,
                                            mode: 'blacklist',
                                          });
                                        }}
                                        className="px-2.5 py-1.5 rounded-md bg-red-950/60 text-red-300 border border-red-800/50 hover:opacity-90 text-xs font-medium transition-opacity"
                                      >
                                        Blacklist
                                      </button>
                                    )}
                                  </>
                                )}
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const r = await adminAPI.toggleUserStatus(item.id as string);
                                    toast.success(r.data.message);
                                    fetchData();
                                  }}
                                  className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-medium border transition-colors ${
                                    item.isActive
                                      ? 'bg-red-950/60 text-red-300 border-red-800/50 hover:opacity-90'
                                      : 'bg-emerald-pill-bg text-emerald-pill-text border-night-border hover:opacity-90'
                                  }`}
                                >
                                  {item.isActive ? (
                                    <>
                                      <Ban className="w-3.5 h-3.5" /> Suspend
                                    </>
                                  ) : (
                                    <>
                                      <CheckCircle className="w-3.5 h-3.5" /> Restore
                                    </>
                                  )}
                                </button>
                              </div>
                            )}
                            {activeTab === 'donations' && (
                              <div className="flex items-center justify-end gap-2">
                                <StatusPill
                                  tone={getDonationStatusTone(item.status as string)}
                                  icon={<Activity className="w-3 h-3" />}
                                >
                                  {item.status as string}
                                </StatusPill>
                                <button
                                  type="button"
                                  onClick={() => void handleViewDonation(item.id as string)}
                                  className="px-3 py-1.5 rounded-md border border-night-border bg-night-surface-high text-night-text hover:bg-night-bg text-xs font-medium transition-colors"
                                >
                                  View
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>

          {/* Right 4-Col: Platform Activity & Queue Jump */}
          <aside className="lg:col-span-4 flex flex-col gap-4">
            <div className="bg-night-surface border border-night-border rounded-xl p-5 flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <h2 className="font-headline font-semibold text-lg text-night-text">
                  Platform Activity
                </h2>
                <span className="text-xs text-night-muted tabular-nums">
                  {recentFeed.length} updates
                </span>
              </div>

              {recentFeed.length === 0 ? (
                <div className="bg-night-surface-high border border-night-border rounded-lg p-4 text-sm text-night-muted">
                  All queues are clear right now.
                </div>
              ) : (
                <div className="space-y-3">
                  {recentFeed.map((item) => (
                    <div
                      key={item.id}
                      className="bg-night-surface-high border border-night-border rounded-lg p-3.5 flex flex-col gap-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-night-text truncate">
                          {item.title}
                        </span>
                        <StatusPill tone={priorityTone(item.priority)}>
                          {item.priority}
                        </StatusPill>
                      </div>
                      <p className="text-xs text-night-muted">{item.message}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-night-surface border border-night-border rounded-xl p-5 flex flex-col gap-3">
              <h2 className="font-headline font-semibold text-base text-night-text">
                Operations Shortcuts
              </h2>
              <div className="divide-y divide-night-border">
                <button
                  type="button"
                  onClick={() => setActiveTab('pending')}
                  className="w-full py-2.5 flex items-center justify-between text-sm text-night-muted hover:text-night-text transition-colors text-left"
                >
                  <span>Review NGO queue</span>
                  <StatusPill tone={summary.pendingNgos > 0 ? 'amber' : 'emerald'}>
                    {summary.pendingNgos}
                  </StatusPill>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setUserRoleFilter('VOLUNTEER');
                    setActiveTab('users');
                  }}
                  className="w-full py-2.5 flex items-center justify-between text-sm text-night-muted hover:text-night-text transition-colors text-left"
                >
                  <span>Manage volunteers</span>
                  <StatusPill tone="emerald">{summary.volunteers}</StatusPill>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('flagged')}
                  className="w-full py-2.5 flex items-center justify-between text-sm text-night-muted hover:text-night-text transition-colors text-left"
                >
                  <span>Inspect flagged listings</span>
                  <StatusPill tone={summary.flagged > 0 ? 'danger' : 'neutral'}>
                    {summary.flagged}
                  </StatusPill>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('tickets')}
                  className="w-full py-2.5 flex items-center justify-between text-sm text-night-muted hover:text-night-text transition-colors text-left"
                >
                  <span>Open support desk</span>
                  <StatusPill tone={summary.tickets > 0 ? 'amber' : 'neutral'}>
                    {summary.tickets}
                  </StatusPill>
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/dashboard/profile')}
                  className="w-full py-2.5 flex items-center justify-between text-sm text-night-muted hover:text-night-text transition-colors text-left"
                >
                  <span>My profile</span>
                  <ArrowUpRight className="w-3.5 h-3.5 text-emerald-bright" />
                </button>
              </div>
            </div>
          </aside>
        </div>
      </main>

      {/* Certificate Preview */}
      {certUrl && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-4xl bg-night-surface border border-night-border rounded-xl overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between px-5 py-3 border-b border-night-border">
              <h3 className="font-headline text-night-text font-semibold">
                Registration Certificate
              </h3>
              <button
                type="button"
                onClick={() => setCertUrl(null)}
                className="text-night-muted hover:text-night-text p-1 rounded-md"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="bg-night-bg h-[70vh]">
              {certUrl.toLowerCase().includes('.pdf') ? (
                <iframe src={certUrl} title="Certificate" className="w-full h-full" />
              ) : (
                <img src={certUrl} alt="Certificate" className="w-full h-full object-contain" />
              )}
            </div>
          </div>
        </div>
      )}

      {selectedTicket && (
        <TicketModal
          ticket={selectedTicket}
          onClose={() => setSelectedTicket(null)}
          onUpdate={fetchData}
        />
      )}

      {donationModalOpen && (
        <DonationDetailModal
          donation={selectedDonationDetail}
          loading={donationDetailLoading}
          error={donationDetailError}
          onClose={() => {
            donationRequestRef.current += 1;
            setDonationModalOpen(false);
            setSelectedDonationDetail(null);
            setDonationDetailError(null);
          }}
        />
      )}

      {/* Donor Blacklist Confirmation Modal */}
      {blacklistTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={
            blacklistTarget.mode === 'blacklist'
              ? 'Confirm Donor Blacklist'
              : 'Remove Donor From Blacklist'
          }
        >
          <div className="w-full max-w-md bg-night-surface border border-night-border rounded-xl p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-headline text-lg font-semibold text-night-text">
                  {blacklistTarget.mode === 'blacklist'
                    ? 'Blacklist Donor Account'
                    : 'Remove Donor From Blacklist'}
                </h3>
                <p className="text-xs text-night-muted mt-0.5">
                  {blacklistTarget.user.organizationName || blacklistTarget.user.name} ·{' '}
                  {blacklistTarget.user.email}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBlacklistTarget(null)}
                aria-label="Close blacklist dialog"
                className="text-night-muted hover:text-night-text p-1 rounded-md"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-night-muted leading-relaxed bg-night-surface-high border border-night-border rounded-lg p-3">
              {blacklistTarget.mode === 'blacklist'
                ? 'Blacklisting prevents this donor from creating new donations while preserving existing history and allowing active NGO claims and volunteer pickups to finish uninterrupted.'
                : 'Removing this donor from the blacklist will restore their ability to create new food donations. Existing blacklist audit logs will be retained.'}
            </p>

            <div>
              <label
                htmlFor="donor-blacklist-reason"
                className="block text-xs font-medium text-night-muted mb-1.5"
              >
                {blacklistTarget.mode === 'blacklist'
                  ? 'Policy Violation Reason (Required, min 5 characters)'
                  : 'Reason for Removal (Optional)'}
              </label>
              <textarea
                id="donor-blacklist-reason"
                rows={3}
                value={blacklistReasonInput}
                onChange={(e) => setBlacklistReasonInput(e.target.value)}
                placeholder={
                  blacklistTarget.mode === 'blacklist'
                    ? 'e.g., Repeated misleading food quality descriptions and post-claim cancellations'
                    : 'Optional note explaining why restriction is lifted...'
                }
                className="w-full bg-night-bg border border-night-border rounded-lg px-3 py-2 text-sm text-night-text focus:outline-none focus:border-emerald-bright"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setBlacklistTarget(null)}
                className="px-4 py-2 rounded-md border border-night-border bg-night-surface-high text-night-text hover:bg-night-bg text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  blacklistSubmitting ||
                  (blacklistTarget.mode === 'blacklist' &&
                    blacklistReasonInput.trim().length < 5)
                }
                onClick={() => void handleConfirmBlacklistAction()}
                className={`px-4 py-2 rounded-md text-xs font-medium text-white disabled:opacity-50 transition-colors ${
                  blacklistTarget.mode === 'blacklist'
                    ? 'bg-red-600 hover:bg-red-500'
                    : 'bg-emerald-cta hover:bg-emerald-cta-hover'
                }`}
              >
                {blacklistSubmitting
                  ? 'Saving...'
                  : blacklistTarget.mode === 'blacklist'
                    ? 'Confirm Blacklist'
                    : 'Confirm Removal'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Donor Blacklist & Audit History Details Modal */}
      {userDetailsModal && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Donor Account Details"
        >
          <div className="w-full max-w-lg bg-night-surface border border-night-border rounded-xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-night-border">
              <div>
                <h3 className="font-headline text-night-text font-semibold">
                  {userDetailsModal.user.organizationName || userDetailsModal.user.name}
                </h3>
                <p className="text-xs text-night-muted">{userDetailsModal.user.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setUserDetailsModal(null)}
                aria-label="Close donor details"
                className="text-night-muted hover:text-night-text p-1 rounded-md"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4">
              <div className="bg-night-surface-high border border-night-border rounded-lg p-4 space-y-2 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-night-muted uppercase tracking-wider">
                    Donor Status
                  </span>
                  <StatusPill
                    tone={userDetailsModal.user.isBlacklisted ? 'danger' : 'emerald'}
                  >
                    {userDetailsModal.user.isBlacklisted ? 'BLACKLISTED' : 'ACTIVE'}
                  </StatusPill>
                </div>
                {userDetailsModal.user.blacklistReason && (
                  <div>
                    <p className="text-xs text-night-muted">Latest Blacklist Reason</p>
                    <p className="text-night-text">{userDetailsModal.user.blacklistReason}</p>
                  </div>
                )}
                {userDetailsModal.user.blacklistedAt && (
                  <p className="text-xs text-night-muted tabular-nums">
                    Blacklisted on: {formatDateTime(userDetailsModal.user.blacklistedAt)}
                  </p>
                )}
                {userDetailsModal.user.unblacklistedAt && (
                  <p className="text-xs text-night-muted tabular-nums">
                    Unblacklisted on: {formatDateTime(userDetailsModal.user.unblacklistedAt)}
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-night-muted">
                  Blacklist Audit History
                </p>
                {userDetailsModal.loading ? (
                  <LoadingState message="Loading audit history..." />
                ) : userDetailsModal.history.length === 0 ? (
                  <p className="text-xs text-night-muted">
                    No blacklist actions recorded for this donor.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {userDetailsModal.history.map((entry) => (
                      <div
                        key={entry.id}
                        className="bg-night-surface-high border border-night-border rounded-lg p-3 text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <StatusPill
                            tone={entry.action === 'BLACKLISTED' ? 'danger' : 'emerald'}
                          >
                            {entry.action}
                          </StatusPill>
                          <span className="text-night-muted tabular-nums">
                            {formatDateTime(entry.createdAt)}
                          </span>
                        </div>
                        <p className="text-night-text">{entry.reason}</p>
                        <p className="text-night-muted">By: {entry.adminName}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
