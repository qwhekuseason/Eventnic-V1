import { NavLink, Link, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useNominations } from '../contexts/NominationsContext';
import { useEvents } from '../contexts/EventsContext';

interface NavItem {
  to: string;
  label: string;
  icon: string;
  end?: boolean;
  badge?: number;
}

function useNav(): { title: string; items: NavItem[] }[] {
  const { user } = useAuth();
  const { nominations } = useNominations();
  const { getEventsByOrganizer } = useEvents();
  const role = user?.role;

  const myEventIds = new Set(getEventsByOrganizer(user?.email || '').map((e) => e.id));
  const pendingNominations = nominations.filter((n) => n.status === 'pending' && myEventIds.has(n.eventId)).length;

  const organizer: NavItem[] = [
    { to: '/dashboard', label: 'Overview', icon: 'space_dashboard', end: true },
    { to: '/event-analytics', label: 'Event analytics', icon: 'monitoring' },
    { to: '/event-attendees', label: 'Attendees', icon: 'group' },
    { to: '/organizer/nominations', label: 'Nominations', icon: 'how_to_reg', badge: pendingNominations },
    { to: '/organizer/scanner', label: 'Check-in scanner', icon: 'qr_code_scanner' },
    { to: '/organizer/broadcasts', label: 'Broadcasts', icon: 'campaign' },
    { to: '/organizer/transactions', label: 'Transactions', icon: 'receipt_long' },
    { to: '/marketplace', label: 'Find vendors', icon: 'storefront' },
  ];
  const account: NavItem[] = [
    ...(role === 'ORGANIZER' || role === 'ADMIN' ? [{ to: '/settings/payout', label: 'Payouts', icon: 'account_balance_wallet' }] : []),
    { to: '/settings', label: 'Settings', icon: 'settings', end: true },
  ];

  if (role === 'ADMIN') {
    return [
      {
        title: 'Platform',
        items: [
          { to: '/admin', label: 'Overview', icon: 'space_dashboard', end: true },
          { to: '/admin/moderation', label: 'Event moderation', icon: 'gavel' },
          { to: '/admin/users', label: 'Users', icon: 'manage_accounts' },
          { to: '/admin/transactions', label: 'Transactions', icon: 'receipt_long' },
          { to: '/admin/marketplace', label: 'Vendor listings', icon: 'storefront' },
          { to: '/admin/messages', label: 'Inbox', icon: 'mail' },
        ],
      },
      { title: 'Organizer tools', items: organizer },
      { title: 'Account', items: account },
    ];
  }
  if (role === 'ORGANIZER') return [{ title: 'Manage', items: organizer }, { title: 'Account', items: account }];
  if (role === 'VENDOR') {
    return [
      { title: 'Your business', items: [
        { to: '/vendor', label: 'My listings', icon: 'storefront', end: true },
        { to: '/vendor/enquiries', label: 'Enquiries', icon: 'forum' },
        { to: '/marketplace', label: 'View marketplace', icon: 'open_in_new' },
      ] },
      { title: 'Account', items: account },
    ];
  }
  if (role === 'NOMINEE') {
    return [
      { title: 'Campaign', items: [
        { to: '/nominee', label: 'My campaign', icon: 'campaign', end: true },
        { to: '/nominee/results', label: 'Results', icon: 'leaderboard' },
      ] },
      { title: 'Account', items: account },
    ];
  }
  return [
    { title: 'You', items: [
      { to: '/voter-dashboard', label: 'My votes', icon: 'how_to_vote' },
      { to: '/my-tickets', label: 'My tickets', icon: 'confirmation_number' },
    ] },
    { title: 'Account', items: account },
  ];
}

const itemClass = (isActive: boolean) =>
  `flex items-center gap-3 px-3 h-9 text-[14px] font-medium border-l-2 ${
    isActive ? 'bg-surface text-on-surface border-primary font-semibold' : 'text-on-surface-variant hover:text-on-surface hover:bg-surface border-transparent'
  }`;

export default function DashboardShell({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const groups = useNav();
  const canCreate = user?.role === 'ORGANIZER' || user?.role === 'ADMIN';
  const blocked = user?.verificationStatus === 'PENDING' || user?.status === 'suspended';
  const allItems = groups.flatMap((g) => g.items);

  return (
    <div className="pt-16 min-h-screen bg-background">
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex fixed top-16 bottom-0 left-0 w-64 flex-col border-r border-outline-variant bg-surface-container-lowest">
        <div className="p-md">
          {user?.role === 'VENDOR' && (
            <Link to="/vendor/listings/new" className="btn-primary w-full">
              <span className="material-symbols-outlined !text-[20px]">add</span> New listing
            </Link>
          )}
          {canCreate && (
            <Link
              to="/create-event/basic-info"
              aria-disabled={blocked}
              onClick={(e) => blocked && e.preventDefault()}
              className={`btn-primary w-full ${blocked ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              <span className="material-symbols-outlined !text-[20px]">add</span> Create event
            </Link>
          )}
        </div>
        <nav className="flex-1 overflow-y-auto px-md pb-md space-y-lg" aria-label="Dashboard">
          {groups.map((g) => (
            <div key={g.title}>
              <p className="px-3 mb-1.5 text-[10px] font-bold uppercase tracking-[0.18em] text-outline">{g.title}</p>
              <div className="space-y-0.5">
                {g.items.map((item) => (
                  <NavLink key={item.to + item.label} to={item.to} end={item.end} className={({ isActive }) => itemClass(isActive)}>
                    <span className="material-symbols-outlined !text-[20px]">{item.icon}</span>
                    <span className="flex-1 truncate">{item.label}</span>
                    {!!item.badge && <span className="min-w-5 h-5 px-1.5 bg-error text-white text-[11px] font-bold flex items-center justify-center">{item.badge}</span>}
                  </NavLink>
                ))}
              </div>
            </div>
          ))}
        </nav>
        <div className="p-md border-t border-outline-variant flex items-center gap-3">
          <span className="w-9 h-9 rounded-full bg-primary text-on-primary flex items-center justify-center font-semibold text-sm shrink-0">
            {(user?.name || 'U').charAt(0).toUpperCase()}
          </span>
          <div className="min-w-0">
            <p className="text-[14px] font-semibold text-on-surface truncate">{user?.name}</p>
            <p className="text-[12px] text-on-surface-variant truncate capitalize">{(user?.role || '').toLowerCase()}</p>
          </div>
        </div>
      </aside>

      {/* Mobile tab bar */}
      <nav className="lg:hidden sticky top-16 z-30 bg-background/95 backdrop-blur border-b border-outline-variant" aria-label="Dashboard">
        <div className="flex gap-1 overflow-x-auto px-margin py-2 [scrollbar-width:none]">
          {allItems.map((item) => (
            <NavLink
              key={item.to + item.label}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `shrink-0 h-9 px-3 text-[13px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap ${isActive ? 'bg-on-surface text-background' : 'text-on-surface-variant hover:bg-surface-container'}`}
            >
              <span className="material-symbols-outlined !text-[18px]">{item.icon}</span>
              {item.label}
              {!!item.badge && <span className="min-w-4 h-4 px-1 bg-error text-white text-[10px] font-bold flex items-center justify-center">{item.badge}</span>}
            </NavLink>
          ))}
        </div>
      </nav>

      <div className="lg:pl-64" key={pathname}>
        {children}
      </div>
    </div>
  );
}

/** Standard page title row for dashboard screens. */
export function PageHeader({ title, description, actions, back }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; back?: { to: string; label: string } }) {
  return (
    <div className="mb-xl pb-md border-b border-outline-variant">
      {back && (
        <Link to={back.to} className="inline-flex items-center gap-1 text-[14px] font-medium text-on-surface-variant hover:text-on-surface mb-sm">
          <span className="material-symbols-outlined !text-[18px]">arrow_back</span> {back.label}
        </Link>
      )}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-md">
        <div className="min-w-0">
          <h1 className="text-[28px] sm:text-[34px] font-extrabold tracking-[-0.035em] text-on-surface leading-[1.05]">{title}</h1>
          {description && <p className="text-on-surface-variant mt-1">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-sm shrink-0">{actions}</div>}
      </div>
    </div>
  );
}

/** KPI tile used on dashboard overviews. */
export function StatCard({ label, value, icon, hint, tone = 'primary' }: { label: string; value: ReactNode; icon: string; hint?: ReactNode; tone?: 'primary' | 'emerald' | 'amber' | 'sky' }) {
  const tones = {
    primary: 'text-primary',
    emerald: 'text-emerald-600',
    amber: 'text-amber-600',
    sky: 'text-sky-600',
  };
  return (
    <div className="bg-surface border border-outline-variant border-t-2 border-t-on-surface p-lg">
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-on-surface-variant">{label}</p>
        <span className={`material-symbols-outlined !text-[20px] ${tones[tone]}`} aria-hidden>{icon}</span>
      </div>
      <p className="text-[32px] font-extrabold tracking-[-0.03em] text-on-surface mt-3 leading-none tabular-nums">{value}</p>
      {hint && <div className="text-[13px] text-on-surface-variant mt-1">{hint}</div>}
    </div>
  );
}
