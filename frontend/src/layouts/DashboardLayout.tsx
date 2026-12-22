import { useEffect, useState, type ReactNode } from 'react';
import { Link, Outlet, useNavigate, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  PlusCircle,
  Map,
  History,
  TrendingUp,
  User,
  Navigation2,
  Trophy,
  LifeBuoy,
  AlertTriangle,
  MapPin,
  Star,
  Languages,
  Settings,
  Radio,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getNotifications, getUserProfile } from '../services/api';
import { socketService } from '../services/socket';
import { OpsHeader, type OpsNavItem, type OpsSecondaryItem } from '../components/mealbridge/OpsHeader';
import { LiveTrackingProvider } from '../contexts/LiveTrackingContext';
import { useLiveTracking } from '../contexts/liveTrackingStore';

export default function DashboardLayout() {
  return (
    <LiveTrackingProvider>
      <DashboardShell />
    </LiveTrackingProvider>
  );
}

function DashboardShell() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { isSharing, stopSharing } = useLiveTracking();
  const [unreadCount, setUnreadCount] = useState(0);
  const [profileReady, setProfileReady] = useState(false);

  const user = JSON.parse(localStorage.getItem('user') || '{}');
  const userRole = (user.role || 'donor').toLowerCase();
  const isRedirecting =
    location.pathname === '/dashboard' &&
    (userRole === 'ngo' || userRole === 'volunteer' || userRole === 'admin');

  useEffect(() => {
    getUserProfile()
      .then((fresh) => {
        if (fresh && typeof fresh === 'object' && 'id' in fresh) {
          const existing = JSON.parse(localStorage.getItem('user') || '{}');
          localStorage.setItem('user', JSON.stringify({ ...existing, ...fresh }));
        }
      })
      .catch(() => {})
      .finally(() => setProfileReady(true));
  }, []);

  useEffect(() => {
    if (location.pathname === '/dashboard') {
      if (userRole === 'ngo') {
        navigate('/dashboard/ngo', { replace: true });
      } else if (userRole === 'volunteer') {
        navigate('/dashboard/volunteer', { replace: true });
      } else if (userRole === 'admin') {
        navigate('/admin-dashboard', { replace: true });
      }
    }
  }, [userRole, location.pathname, navigate]);

  useEffect(() => {
    socketService.connect();

    async function loadNotifications() {
      try {
        const notifications = await getNotifications();
        setUnreadCount(notifications.filter((n) => !n.read).length);
      } catch (error) {
        console.error('Failed to load notifications:', error);
      }
    }

    void loadNotifications();

    const unsubNotif = socketService.onNotification(() => {
      setUnreadCount((prev) => prev + 1);
    });

    return () => {
      unsubNotif();
    };
  }, []);

  const logout = () => {
    stopSharing();
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    navigate('/login');
  };

  const homePath =
    userRole === 'ngo'
      ? '/dashboard/ngo'
      : userRole === 'volunteer'
        ? '/dashboard/volunteer'
        : userRole === 'admin'
          ? '/admin-dashboard'
          : '/dashboard';

  const isExactOrPrefix = (path: string) => {
    if (path === '/dashboard') {
      return location.pathname === '/dashboard';
    }
    return location.pathname.startsWith(path);
  };

  const roleSubtitle =
    userRole === 'ngo'
      ? 'NGO'
      : userRole === 'volunteer'
        ? 'Courier Ops'
        : userRole === 'admin'
          ? 'Platform Ops'
          : 'Donor Hub';

  const primaryNav: OpsNavItem[] =
    userRole === 'admin'
      ? [
          {
            key: 'admin-console',
            label: 'Admin Console',
            to: '/admin-dashboard',
            active: false,
            icon: <LayoutDashboard className="w-4 h-4" />,
          },
          {
            key: 'profile',
            label: t('profile'),
            to: '/dashboard/profile',
            active: isExactOrPrefix('/dashboard/profile'),
            icon: <User className="w-4 h-4" />,
          },
        ]
      : userRole === 'ngo'
      ? [
          {
            key: 'ngo-feed',
            label: 'Live Feed',
            to: '/dashboard/ngo',
            active: isExactOrPrefix('/dashboard/ngo'),
            icon: <LayoutDashboard className="w-4 h-4" />,
          },
          {
            key: 'map',
            label: t('discover'),
            to: '/dashboard/map',
            active: isExactOrPrefix('/dashboard/map'),
            icon: <Map className="w-4 h-4" />,
          },
          {
            key: 'history',
            label: 'Receipts',
            to: '/dashboard/history',
            active: isExactOrPrefix('/dashboard/history'),
            icon: <History className="w-4 h-4" />,
          },
          {
            key: 'impact',
            label: t('impact'),
            to: '/dashboard/impact',
            active: isExactOrPrefix('/dashboard/impact'),
            icon: <TrendingUp className="w-4 h-4" />,
          },
        ]
      : userRole === 'volunteer'
        ? [
            {
              key: 'vol-ops',
              label: 'Missions',
              to: '/dashboard/volunteer',
              active: isExactOrPrefix('/dashboard/volunteer'),
              icon: <LayoutDashboard className="w-4 h-4" />,
            },
            {
              key: 'location',
              label: t('liveTracking'),
              to: '/dashboard/location',
              active: isExactOrPrefix('/dashboard/location'),
              icon: <Navigation2 className="w-4 h-4" />,
            },
            {
              key: 'navigation',
              label: t('navigationLabel'),
              to: '/dashboard/navigation',
              active: isExactOrPrefix('/dashboard/navigation'),
              icon: <MapPin className="w-4 h-4" />,
            },
            {
              key: 'map',
              label: t('discover'),
              to: '/dashboard/map',
              active: isExactOrPrefix('/dashboard/map'),
              icon: <Map className="w-4 h-4" />,
            },
          ]
        : [
            {
              key: 'donor-home',
              label: t('dashboard'),
              to: '/dashboard',
              active: isExactOrPrefix('/dashboard'),
              icon: <LayoutDashboard className="w-4 h-4" />,
            },
            {
              key: 'add',
              label: t('addFood'),
              to: '/dashboard/add',
              active: isExactOrPrefix('/dashboard/add'),
              icon: <PlusCircle className="w-4 h-4" />,
            },
            {
              key: 'map',
              label: t('discover'),
              to: '/dashboard/map',
              active: isExactOrPrefix('/dashboard/map'),
              icon: <Map className="w-4 h-4" />,
            },
            {
              key: 'history',
              label: t('history'),
              to: '/dashboard/history',
              active: isExactOrPrefix('/dashboard/history'),
              icon: <History className="w-4 h-4" />,
            },
          ];

  const secondaryNav: OpsSecondaryItem[] =
    userRole === 'admin'
      ? []
      : [
    ...(userRole === 'ngo'
      ? [
          {
            key: 'navigation',
            label: t('navigationLabel'),
            to: '/dashboard/navigation',
            icon: <MapPin className="w-4 h-4" />,
          },
        ]
      : []),
    ...(userRole === 'donor'
      ? [
          {
            key: 'impact',
            label: t('impact'),
            to: '/dashboard/impact',
            icon: <TrendingUp className="w-4 h-4" />,
          },
        ]
      : []),
    ...(userRole === 'volunteer'
      ? [
          {
            key: 'history',
            label: t('history'),
            to: '/dashboard/history',
            icon: <History className="w-4 h-4" />,
          },
          {
            key: 'impact',
            label: t('impact'),
            to: '/dashboard/impact',
            icon: <TrendingUp className="w-4 h-4" />,
          },
        ]
      : []),
    {
      key: 'alerts',
      label: t('nearExpiry'),
      to: '/dashboard/alerts',
      icon: <AlertTriangle className="w-4 h-4" />,
    },
    {
      key: 'leaderboard',
      label: t('leaderboards'),
      to: '/dashboard/leaderboard',
      icon: <Trophy className="w-4 h-4" />,
    },
    ...(userRole !== 'volunteer'
      ? [
          {
            key: 'feedback',
            label: t('ratings'),
            to: '/dashboard/feedback',
            icon: <Star className="w-4 h-4" />,
          },
        ]
      : []),
    {
      key: 'support',
      label: t('support'),
      to: '/dashboard/support',
      icon: <LifeBuoy className="w-4 h-4" />,
    },
    {
      key: 'profile',
      label: t('profile'),
      to: '/dashboard/profile',
      icon: <User className="w-4 h-4" />,
    },
    {
      key: 'accessibility',
      label: t('accessibilitySettings'),
      to: '/dashboard/accessibility',
      icon: <Languages className="w-4 h-4" />,
    },
    {
      key: 'preferences',
      label: t('preferences'),
      to: '/dashboard/preferences',
      icon: <Settings className="w-4 h-4" />,
    },
  ];

  const primaryAction: ReactNode =
    userRole === 'admin' ? (
      <Link
        to="/admin-dashboard"
        className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md bg-emerald-cta hover:bg-emerald-cta-hover text-white text-sm font-medium whitespace-nowrap transition-colors"
      >
        <LayoutDashboard className="w-4 h-4" />
        <span>Admin Console</span>
      </Link>
    ) : userRole === 'donor' ? (
      <Link
        to="/dashboard/add"
        className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md bg-emerald-cta hover:bg-emerald-cta-hover text-white text-sm font-medium whitespace-nowrap transition-colors"
      >
        <PlusCircle className="w-4 h-4" />
        <span>{t('addFood')}</span>
      </Link>
    ) : userRole === 'ngo' ? (
      <Link
        to="/dashboard/map"
        className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md bg-emerald-cta hover:bg-emerald-cta-hover text-white text-sm font-medium whitespace-nowrap transition-colors"
      >
        <Map className="w-4 h-4" />
        <span>{t('discover')}</span>
      </Link>
    ) : (
      <Link
        to="/dashboard/location"
        className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md text-white text-sm font-medium whitespace-nowrap transition-colors ${
          isSharing
            ? 'bg-emerald-cta ring-1 ring-emerald-bright/60'
            : 'bg-emerald-cta hover:bg-emerald-cta-hover'
        }`}
      >
        {isSharing ? (
          <Radio className="w-4 h-4 animate-pulse text-emerald-bright" />
        ) : (
          <Navigation2 className="w-4 h-4" />
        )}
        <span>{isSharing ? 'Live Sharing Active' : t('liveTracking')}</span>
      </Link>
    );

  const identityLabel = user.organizationName || user.name || 'MealBridge User';
  const isVerifiedDot = userRole === 'ngo' ? Boolean(user.isVerified) : true;

  return (
    <div className="min-h-screen flex flex-col bg-night-bg text-night-text font-body">
      <OpsHeader
        subtitle={roleSubtitle}
        primaryNav={primaryNav}
        secondaryNav={secondaryNav}
        identityLabel={identityLabel}
        identityVerified={isVerifiedDot}
        unreadCount={unreadCount}
        notificationsTo="/dashboard/notifications"
        primaryAction={primaryAction}
        onSignOut={logout}
        signOutLabel={t('signOut')}
        brandTo={homePath}
      />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-8 py-6 flex flex-col gap-6">
        {isRedirecting || !profileReady ? (
          <div className="flex-1 flex items-center justify-center py-24">
            <div className="text-center">
              <div className="w-10 h-10 rounded-full border-2 border-night-border border-t-emerald-bright animate-spin mx-auto mb-3" />
              <p className="text-sm text-night-muted">{t('loading')}</p>
            </div>
          </div>
        ) : (
          <Outlet />
        )}
      </main>
    </div>
  );
}
