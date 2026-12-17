import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { lazy, Suspense, useEffect } from 'react';
import { Toaster } from 'react-hot-toast';
import Header from './components/Header';
import Footer from './components/Footer';
import ProtectedRoute from './components/ProtectedRoute';
import { AuthProvider } from './contexts/AuthContext';
import { EventsProvider } from './contexts/EventsContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { useAuth } from './contexts/AuthContext';
import DashboardShell from './components/DashboardShell';
import { isDashboardPath } from './utils/dashboard';
// Shown while a page's code chunk loads: a slim progress bar, not a full-screen takeover.
function LoadingFallback() {
  return (
    <div className="min-h-[60vh]" aria-busy="true" aria-label="Loading">
      <div className="fixed top-0 inset-x-0 h-0.5 z-[60] overflow-hidden bg-primary/15">
        <div className="h-full w-1/3 bg-primary animate-[loading-bar_1s_ease-in-out_infinite]" />
      </div>
    </div>
  );
}

// New page → start at the top (but keep in-page #anchor jumps working).
function ScrollToTop() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (!hash) window.scrollTo(0, 0);
  }, [pathname, hash]);
  return null;
}

// Lazy load all page components
const Page404PageNotFoundEventnic = lazy(() => import('./pages/Page404PageNotFoundEventnic'));
const AboutEventnic = lazy(() => import('./pages/AboutEventnic'));
const AttendeeListOrdersEventnic = lazy(() => import('./pages/AttendeeListOrdersEventnic'));
const CheckoutEventnic = lazy(() => import('./pages/CheckoutEventnic'));
const ContactEventnic = lazy(() => import('./pages/ContactEventnic'));
const CreateEventBasicInfoEventnic = lazy(() => import('./pages/CreateEventBasicInfoEventnic'));
const CreateEventReviewEventnic = lazy(() => import('./pages/CreateEventReviewEventnic'));
const CreateEventScheduleEventnic = lazy(() => import('./pages/CreateEventScheduleEventnic'));
const CreateEventTicketsEventnic = lazy(() => import('./pages/CreateEventTicketsEventnic'));
const EditEventEventnic = lazy(() => import('./pages/EditEventEventnic'));
const EventnicEventManagementPlatform = lazy(() => import('./pages/EventnicEventManagementPlatform'));
const EventOverviewAnalyticsEventnic = lazy(() => import('./pages/EventOverviewAnalyticsEventnic'));
const ExploreEventsEventnic = lazy(() => import('./pages/ExploreEventsEventnic'));
const ForgotPasswordEventnic = lazy(() => import('./pages/auth/PasswordResetApi').then((m) => ({ default: m.ForgotPasswordApi })));
const HelpCenterEventnic = lazy(() => import('./pages/HelpCenterEventnic'));
const HomeEventnic = lazy(() => import('./pages/HomeEventnic'));
const LoginEventnic = lazy(() => import('./pages/auth/SignInApi'));
const VerifyEmail = lazy(() => import('./pages/auth/VerifyEmail'));
const ResetPasswordApi = lazy(() => import('./pages/auth/PasswordResetApi').then((m) => ({ default: m.ResetPasswordApi })));
const TwoFactor = lazy(() => import('./pages/auth/TwoFactor'));
const MyTicketsEventnic = lazy(() => import('./pages/MyTicketsEventnic'));
const PricingEventnic = lazy(() => import('./pages/PricingEventnic'));
const TicketingEventnic = lazy(() => import('./pages/TicketingEventnic'));
const OrganizerDashboardEventnic = lazy(() => import('./pages/OrganizerDashboardEventnic'));
const PaymentSuccessfulEventnic = lazy(() => import('./pages/PaymentSuccessfulEventnic'));
const PayoutSettingsEventnic = lazy(() => import('./pages/PayoutSettingsApi'));
const AccountSettingsEventnic = lazy(() => import('./pages/AccountSettingsEventnic'));

const PrivacyPolicyEventnic = lazy(() => import('./pages/PrivacyPolicyEventnic'));
const RefundPolicyEventnic = lazy(() => import('./pages/RefundPolicyEventnic'));
const PaymentFailedEventnic = lazy(() => import('./pages/PaymentFailedEventnic'));
const TicketLookupEventnic = lazy(() => import('./pages/TicketLookupEventnic'));
const PublicEventPage = lazy(() => import('./pages/PublicEventPage'));
const PublicVotingPage = lazy(() => import('./pages/PublicVotingPage'));
const PublicNomineeVotingPage = lazy(() => import('./pages/PublicNomineeVotingPage'));
const SignupEventnic = lazy(() => import('./pages/auth/SignUpApi'));
const TermsOfServiceEventnic = lazy(() => import('./pages/TermsOfServiceEventnic'));
const AdminDashboard = lazy(() => import('./pages/admin/AdminDashboard'));
const NomineeDashboard = lazy(() => import('./pages/nominee/NomineeDashboard'));
const AdminUserManagement = lazy(() => import('./pages/admin/AdminUsersApi'));
const AdminEventModeration = lazy(() => import('./pages/admin/AdminEventModeration'));
const OrganizerEmailBroadcasts = lazy(() => import('./pages/organizer/OrganizerBroadcastsApi'));
const OrganizerCheckInScanner = lazy(() => import('./pages/organizer/OrganizerCheckInScanner'));
const OrganizerNominations = lazy(() => import('./pages/organizer/OrganizerNominations'));
const VendorDashboard = lazy(() => import('./pages/vendor/VendorDashboard'));
const VendorListingEditor = lazy(() => import('./pages/vendor/VendorListingEditor'));
const VendorEnquiries = lazy(() => import('./pages/vendor/VendorEnquiries'));
const VendorListingPage = lazy(() => import('./pages/VendorListingPage'));
const AdminMarketplace = lazy(() => import('./pages/admin/AdminMarketplace'));
const NomineeVoteResults = lazy(() => import('./pages/nominee/NomineeVoteResults'));
const PublicNominationForm = lazy(() => import('./pages/PublicNominationForm'));
const Marketplace = lazy(() => import('./pages/Marketplace'));
const VoterDashboard = lazy(() => import('./pages/VoterDashboard'));
const AdminTransactions = lazy(() => import('./pages/admin/AdminTransactionsApi'));
const AdminMessages = lazy(() => import('./pages/admin/AdminMessages'));
const OrganizerTransactions = lazy(() => import('./pages/organizer/OrganizerTransactions'));
const SettingsEventnic = lazy(() => import('./pages/SettingsEventnic'));

function Layout() {
  const location = useLocation();
  const { isAuthenticated } = useAuth();
  const hideHeaderFooter = ['/login', '/signup', '/signup/verification', '/forgot-password', '/verify-email', '/reset-password', '/two-factor'].includes(location.pathname);
  // Signed-in app screens get the sidebar shell and no marketing footer.
  const inDashboard = isAuthenticated && isDashboardPath(location.pathname);

  const routes = (
        <Suspense fallback={<LoadingFallback />}>
          <Routes>
            {/* Public Routes */}
            <Route path="/" element={<HomeEventnic />} />
            <Route path="/about" element={<AboutEventnic />} />
            <Route path="/contact" element={<ContactEventnic />} />
            <Route path="/explore" element={<ExploreEventsEventnic />} />
            <Route path="/marketplace" element={<Marketplace />} />
            <Route path="/marketplace/:id" element={<VendorListingPage />} />
            <Route path="/pricing" element={<PricingEventnic />} />
            <Route path="/ticketing" element={<TicketingEventnic />} />
            <Route path="/checkout" element={<CheckoutEventnic />} />

            <Route path="/login" element={<LoginEventnic />} />
            <Route path="/signup" element={<SignupEventnic />} />
            {/* Organizer business details now live in account settings. */}
            <Route path="/signup/verification" element={<Navigate to="/settings/account" replace />} />
            <Route path="/forgot-password" element={<ForgotPasswordEventnic />} />
            <Route path="/verify-email" element={<VerifyEmail />} />
            <Route path="/reset-password" element={<ResetPasswordApi />} />
            <Route path="/two-factor" element={<TwoFactor />} />
            <Route path="/event/:slug" element={<PublicEventPage />} />
            <Route path="/event/:slug/vote" element={<PublicVotingPage />} />
            <Route path="/event/:slug/vote/:categoryId/:nomineeId" element={<PublicNomineeVotingPage />} />
            <Route path="/payment-success" element={<PaymentSuccessfulEventnic />} />
            <Route path="/payment-failed" element={<PaymentFailedEventnic />} />
            <Route path="/ticket-lookup" element={<TicketLookupEventnic />} />
            <Route path="/my-tickets" element={<MyTicketsEventnic />} />
            <Route path="/event/:slug/nominate" element={<PublicNominationForm />} />
            <Route path="/help" element={<HelpCenterEventnic />} />
            <Route path="/privacy-policy" element={<PrivacyPolicyEventnic />} />
            <Route path="/refund-policy" element={<RefundPolicyEventnic />} />
            <Route path="/terms-of-service" element={<TermsOfServiceEventnic />} />
            <Route path="/eventnic-platform" element={<EventnicEventManagementPlatform />} />

            {/* Admin Routes */}
            <Route path="/admin" element={<ProtectedRoute allowedRoles={['ADMIN']}><AdminDashboard /></ProtectedRoute>} />
            <Route path="/admin/users" element={<ProtectedRoute allowedRoles={['ADMIN']}><AdminUserManagement /></ProtectedRoute>} />
            <Route path="/admin/moderation" element={<ProtectedRoute allowedRoles={['ADMIN']}><AdminEventModeration /></ProtectedRoute>} />
            <Route path="/admin/transactions" element={<ProtectedRoute allowedRoles={['ADMIN']}><AdminTransactions /></ProtectedRoute>} />
            <Route path="/admin/marketplace" element={<ProtectedRoute allowedRoles={['ADMIN']}><AdminMarketplace /></ProtectedRoute>} />
            <Route path="/admin/messages" element={<ProtectedRoute allowedRoles={['ADMIN']}><AdminMessages /></ProtectedRoute>} />

            {/* Organizer Routes */}
            <Route path="/dashboard" element={<ProtectedRoute allowedRoles={['ORGANIZER', 'ADMIN']}><OrganizerDashboardEventnic /></ProtectedRoute>} />
            <Route path="/create-event/basic-info" element={<ProtectedRoute allowedRoles={['ORGANIZER', 'ADMIN']}><CreateEventBasicInfoEventnic /></ProtectedRoute>} />
            <Route path="/create-event/tickets" element={<ProtectedRoute allowedRoles={['ORGANIZER', 'ADMIN']}><CreateEventTicketsEventnic /></ProtectedRoute>} />
            <Route path="/create-event/schedule" element={<ProtectedRoute allowedRoles={['ORGANIZER', 'ADMIN']}><CreateEventScheduleEventnic /></ProtectedRoute>} />
            <Route path="/create-event/review" element={<ProtectedRoute allowedRoles={['ORGANIZER', 'ADMIN']}><CreateEventReviewEventnic /></ProtectedRoute>} />
            <Route path="/event-analytics" element={<ProtectedRoute allowedRoles={['ORGANIZER', 'ADMIN']}><EventOverviewAnalyticsEventnic /></ProtectedRoute>} />
            <Route path="/event/:slug/edit" element={<ProtectedRoute allowedRoles={['ORGANIZER', 'ADMIN']}><EditEventEventnic /></ProtectedRoute>} />
            <Route path="/event-attendees" element={<ProtectedRoute allowedRoles={['ORGANIZER', 'ADMIN']}><AttendeeListOrdersEventnic /></ProtectedRoute>} />
            <Route path="/payout-settings" element={<ProtectedRoute allowedRoles={['ORGANIZER', 'ADMIN']}><PayoutSettingsEventnic /></ProtectedRoute>} />
            <Route path="/organizer/broadcasts" element={<ProtectedRoute allowedRoles={['ORGANIZER', 'ADMIN']}><OrganizerEmailBroadcasts /></ProtectedRoute>} />
            <Route path="/organizer/scanner" element={<ProtectedRoute allowedRoles={['ORGANIZER', 'ADMIN']}><OrganizerCheckInScanner /></ProtectedRoute>} />
            <Route path="/organizer/nominations" element={<ProtectedRoute allowedRoles={['ORGANIZER', 'ADMIN']}><OrganizerNominations /></ProtectedRoute>} />
            {/* Vendors now manage their own listings; old organizer link goes to the public marketplace. */}
            <Route path="/organizer/marketplace" element={<Navigate to="/marketplace" replace />} />

            {/* Vendor Routes */}
            <Route path="/vendor" element={<ProtectedRoute allowedRoles={['VENDOR']}><VendorDashboard /></ProtectedRoute>} />
            <Route path="/vendor/listings/new" element={<ProtectedRoute allowedRoles={['VENDOR']}><VendorListingEditor /></ProtectedRoute>} />
            <Route path="/vendor/listings/:id" element={<ProtectedRoute allowedRoles={['VENDOR']}><VendorListingEditor /></ProtectedRoute>} />
            <Route path="/vendor/enquiries" element={<ProtectedRoute allowedRoles={['VENDOR']}><VendorEnquiries /></ProtectedRoute>} />
            <Route path="/organizer/transactions" element={<ProtectedRoute allowedRoles={['ORGANIZER', 'ADMIN']}><OrganizerTransactions /></ProtectedRoute>} />
            <Route path="/settings" element={<ProtectedRoute allowedRoles={['ORGANIZER', 'ADMIN', 'NOMINEE', 'VOTER', 'VENDOR']}><SettingsEventnic /></ProtectedRoute>} />
            <Route path="/settings/account" element={<ProtectedRoute allowedRoles={['ORGANIZER', 'ADMIN', 'NOMINEE', 'VOTER', 'VENDOR']}><AccountSettingsEventnic /></ProtectedRoute>} />
            <Route path="/settings/payout" element={<ProtectedRoute allowedRoles={['ORGANIZER', 'ADMIN']}><PayoutSettingsEventnic /></ProtectedRoute>} />
            <Route path="/payout-settings" element={<ProtectedRoute allowedRoles={['ORGANIZER', 'ADMIN']}><PayoutSettingsEventnic /></ProtectedRoute>} />

            {/* Voter Routes */}
            <Route path="/voter-dashboard" element={<ProtectedRoute allowedRoles={['VOTER']}><VoterDashboard /></ProtectedRoute>} />

            {/* Nominee Routes */}
            <Route path="/nominee" element={<ProtectedRoute allowedRoles={['NOMINEE']}><NomineeDashboard /></ProtectedRoute>} />
            <Route path="/nominee/results" element={<ProtectedRoute allowedRoles={['NOMINEE']}><NomineeVoteResults /></ProtectedRoute>} />

            {/* 404 */}
            <Route path="*" element={<Page404PageNotFoundEventnic />} />
          </Routes>
        </Suspense>
  );

  return (
    <div className="bg-background text-on-background min-h-screen flex flex-col w-full">
      <ScrollToTop />
      {!hideHeaderFooter && <Header />}
      <div className="flex-grow flex flex-col w-full">
        {inDashboard ? <DashboardShell>{routes}</DashboardShell> : routes}
      </div>
      {!hideHeaderFooter && !inDashboard && <Footer />}
      <Toaster
        position="top-center"
        toastOptions={{
          style: {
            background: 'var(--color-inverse-surface)',
            color: 'var(--color-inverse-on-surface)',
            borderRadius: '12px',
            fontSize: '14px',
            padding: '10px 14px',
            boxShadow: 'var(--shadow-lg)',
          },
        }}
      />
    </div>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <BrowserRouter>
        <AuthProvider>
          <EventsProvider>
            <Layout />
          </EventsProvider>
        </AuthProvider>
      </BrowserRouter>
    </ThemeProvider>
  );
}
