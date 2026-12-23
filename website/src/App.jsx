import PortalBannersProvider from './components/admin/banners/PortalBannersProvider.jsx';
import DashboardLoadingBoundary from './components/admin/layout/DashboardLoadingBoundary.jsx';
import LoadingIndicator from './components/admin/controls/LoadingIndicator.jsx';
import EmailLinkConfirmation from './components/authentication/EmailLinkConfirmation.jsx';
import {readMfaStatus,needsMfa} from './components/authentication/mfa.js';
import React, { useState, useEffect, lazy, Suspense } from 'react';

const MfaPage = lazy(() => import('./components/authentication/MfaPage.jsx'));
import { createBrowserRouter, RouterProvider, Routes, Route, Navigate, useLocation } from 'react-router-dom';

// --- Public Components & Pages ---
import Header from "./components/Header/Header.jsx";
import AdminHeader from "./components/Header/AdminHeader.jsx";
const Resources = lazy(() => import('./components/pages/Resources.jsx'));
const Terms = lazy(() => import('./components/pages/Terms.jsx'));
const Privacy = lazy(() => import('./components/pages/Privacy.jsx'));
const Contact = lazy(() => import('./components/pages/Contact.jsx'));
const SignInPage = lazy(() => import('./components/authentication/SignInPage.jsx'));
const CreateAccount = lazy(() => import('./components/authentication/CreateAccount.jsx'));
const ForgotPassword = lazy(() => import('./components/authentication/ForgotPassword.jsx'));
const SetPassword = lazy(() => import('./components/authentication/SetPassword.jsx'));
import { isAuthenticationPath, readEmailCallback, resolveEmailCallback } from "./components/authentication/authRedirect.js";

// --- Admin Dashboard Component (Protected Area) ---
const AdminLayout = lazy(() => import('./components/admin/layout/AdminLayout.jsx'));
const AreaOverview = lazy(() => import('./components/admin/pages/AdminRoutePages.jsx').then(module => ({ default: module.AreaOverview })));
const CollegeOverview = lazy(() => import('./components/admin/pages/AdminRoutePages.jsx').then(module => ({ default: module.CollegeOverview })));
const FloorDashboard = lazy(() => import('./components/admin/pages/FloorDashboard.jsx'));
const InsightsStudio = lazy(() => import('./components/admin/insights/InsightsStudio.jsx'));
const InsightBuilderPage = lazy(() => import('./components/admin/insights/InsightsStudio.jsx').then(module => ({ default: module.InsightBuilderPage })));
const TeamPage = lazy(() => import('./components/admin/team/TeamPage.jsx'));
const InstitutesPage = lazy(() => import('./components/admin/pages/InstitutesPage.jsx'));
const SystemAdminLayout = lazy(() => import('./components/admin/layout/SystemAdminLayout.jsx'));
const SystemAdminActivityPage = lazy(() => import('./components/admin/pages/SystemAdminActivityPage.jsx'));
const SystemAdminTeamPage = lazy(() => import('./components/admin/team/SystemAdminTeamPage.jsx'));
const NewOrganizationPage = lazy(() => import('./components/admin/pages/NewOrganizationPage.jsx'));
const BannersPage = lazy(() => import('./components/admin/banners/BannersPage.jsx'));
const BannerEditorPage = lazy(() => import('./components/admin/banners/BannerEditorPage.jsx'));
import { PortalProfileContext, usePortalProfile } from './lib/portalProfile.js';
import { DEFAULT_ADMIN_ROUTE } from './components/admin/routing/AdminRouteUtils.jsx';

import styles from "./App.module.css";
import supabase from "./components/helper/SupabaseClients.jsx";
import { hasPortalAccess } from './lib/portalAccess.js';
import { clearPortalCache, leavePortal, redirectToLanding } from './components/authentication/portalExit.js';

// Capture before detectSessionInUrl clears an invite/recovery fragment.
const supabaseEmailCallback = readEmailCallback(window.location);
const supabaseAuthRedirectPath = supabaseEmailCallback.redirectPath;

function AnalyticsAccessRoute({ isLoggedIn, children }) {
    const [access, setAccess] = useState('checking');
    const [profile, setProfile] = useState(null);

    useEffect(() => {
        let active = true;
        let revoked = false;
        let latestRequest = 0;

        const verifyAccess = async () => {
            if (!active || revoked) return;
            const request = ++latestRequest;
            if (!supabase || !isLoggedIn) {
                setAccess('signedOut');
                return;
            }

            try {
                const { data: userResult, error: authError } = await supabase.auth.getUser();
                if (authError) throw authError;
                const userId = userResult?.user?.id;
                if (!userId) {
                    if (active && request === latestRequest) {
                        revoked = true;
                        setAccess('revoked');
                    }
                    return;
                }

                const { data, error } = await supabase
                    .from('profile')
                    .select('role,assigned_institute')
                    .eq('id', userId)
                    .maybeSingle();
                if (error) throw error;
                let accountReady = false;
                if (hasPortalAccess(data)) {
                    const [mfa, readiness] = await Promise.all([
                        readMfaStatus(supabase), supabase.rpc('portal_account_ready'),
                    ]);
                    if (mfa.user_id !== userId) throw new Error('Account changed.');
                    if (!readiness.error && readiness.data !== true) {
                        const membership = await supabase.rpc('portal_member_access_status');
                        if (membership.error && membership.error.code !== 'PGRST202') throw membership.error;
                        if (!membership.error && membership.data?.suspended === true) {
                            if (active && request === latestRequest) { setProfile(null); setAccess('suspended'); }
                            return;
                        }
                        const organization = await supabase.rpc('portal_organization_access_status');
                        if (organization.error && organization.error.code !== 'PGRST202') throw organization.error;
                        if (!organization.error && organization.data?.archived === true) {
                            if (active && request === latestRequest) { setProfile(null); setAccess('archived'); }
                            return;
                        }
                    }
                    if (mfa.ready && needsMfa(mfa)) {
                        if (active && request === latestRequest) setAccess('mfa');
                        return;
                    }
                    if (readiness.error) throw readiness.error;
                    accountReady = readiness.data === true;
                }

                if (active && request === latestRequest) {
                    revoked = !hasPortalAccess(data);
                    setProfile(current => accountReady && !revoked
                        ? current?.id === userId && current.role === data.role && current.assigned_institute === data.assigned_institute ? current : { ...data, id: userId }
                        : null);
                    setAccess(revoked ? 'revoked' : accountReady ? 'allowed' : 'onboarding');
                }
            } catch (error) {
                if (active && request === latestRequest) {
                    revoked = [401, 403].includes(error?.status);
                    setAccess(revoked ? 'revoked' : 'unavailable');
                }
            }
        };

        void verifyAccess();
        if (!supabase || !isLoggedIn) return () => { active = false; };
        const timer = window.setInterval(() => { if (document.visibilityState !== 'hidden') void verifyAccess(); }, 30000);
        const refresh = () => { if (document.visibilityState === 'visible') void verifyAccess(); };
        document.addEventListener('visibilitychange', refresh);
        window.addEventListener('focus', refresh);
        const { data: listener } = supabase.auth.onAuthStateChange(() => {
            window.setTimeout(verifyAccess, 0);
        });
        return () => {
            active = false;
            window.clearInterval(timer);
            document.removeEventListener('visibilitychange', refresh);
            window.removeEventListener('focus', refresh);
            listener?.subscription?.unsubscribe();
        };
    }, [isLoggedIn]);

    useEffect(() => {
        // Remove the complete portal shell before starting session cleanup.
        if (access === 'suspended') void leavePortal(supabase, () => window.location.replace('/login?notice=member_suspended'));
        else if (access === 'archived') void leavePortal(supabase, () => window.location.replace('/login?notice=organization_archived'));
        else if (access === 'revoked') void leavePortal(supabase);
        else if (access === 'unavailable') redirectToLanding();
    }, [access]);

    if (!isLoggedIn) return <Navigate to="/login" replace />;
    if (access === 'mfa') return <Navigate to="/mfa" replace />;
    if (access === 'onboarding') return <Navigate to="/create-account" replace />;
    return access === 'allowed' ? <PortalProfileContext.Provider value={profile}>{children}</PortalProfileContext.Provider> : null;
}

function CheckItAdminRoute({ children }) {
    const profile = usePortalProfile();
    return profile?.role === 'checkit_admin' ? children : <Navigate to={DEFAULT_ADMIN_ROUTE} replace />;
}

function AppShell({ isLoggedIn, setIsLoggedIn }) {
    const location = useLocation();
    const isSystemAdminRoute = location.pathname === '/institutes' || location.pathname.startsWith('/institutes/');
    const isAdminRoute =
        location.pathname.startsWith('/dashboard') ||
        location.pathname.startsWith('/insights-studio') ||
        location.pathname.startsWith('/team') ||
        location.pathname.startsWith('/institutes');

    const isRegularAdminRoute = isAdminRoute && !isSystemAdminRoute;

    const shell = (
        <div className={styles.appLayout} style={{ display: 'flex', flexDirection: 'column', height: isRegularAdminRoute ? '100%' : '100vh' }}>
            
            {!isAuthenticationPath(location.pathname) && !isSystemAdminRoute && !isRegularAdminRoute && (isLoggedIn && isAdminRoute ? <AdminHeader /> : <Header />)}
            
            <div className={styles.mainContent} style={{ flex: 1, overflow: 'hidden', position: 'relative' }}>
                <Suspense fallback={<LoadingIndicator label="Loading page" />}>
                <Routes>

                    {/* ------------------- HOME / MAP ------------------- */}
                    <Route path="/" element={isLoggedIn ? <Navigate to={DEFAULT_ADMIN_ROUTE} replace /> : <Navigate to="/login" replace />} />
                    <Route path="/map" element={isLoggedIn ? <Navigate to={DEFAULT_ADMIN_ROUTE} replace /> : <Navigate to="/login" replace />} />
                    <Route path="/dashboard/institute/pepper_canyon/*" element={<Navigate to={DEFAULT_ADMIN_ROUTE} replace />} />
                    <Route path="/dashboard/pepper_canyon/*" element={<Navigate to={DEFAULT_ADMIN_ROUTE} replace />} />

                    {/* ------------------- ADMIN DASHBOARD ROUTES ------------------- */}
                    <Route path="/dashboard/institute/:collegeId" element={<AdminLayout />}>
                        <Route index element={<CollegeOverview />} />
                        <Route path="corridors/:floorId" element={<FloorDashboard />} />
                        <Route path="corridors/:floorId/:legacyId" element={<Navigate to=".." replace />} />
                        <Route path="area/:buildingId">
                            <Route index element={<AreaOverview />} />
                            <Route path="corridors/:floorId" element={<FloorDashboard />} />
                            <Route path="corridors/:floorId/:legacyId" element={<Navigate to=".." replace />} />
                        </Route>
                    </Route>
                    <Route path="/dashboard/:collegeId" element={<AdminLayout />}>
                        <Route index element={<CollegeOverview />} />
                        <Route path="corridors/:floorId" element={<FloorDashboard />} />
                        <Route path="corridors/:floorId/:legacyId" element={<Navigate to=".." replace />} />
                        <Route path=":buildingId">
                            <Route index element={<Navigate to=".." replace />} />
                            <Route path=":floorId" element={<FloorDashboard />} />
                            <Route path=":floorId/:legacyId" element={<Navigate to=".." replace />} />
                        </Route>
                    </Route>
                    <Route path="/dashboard/college/:collegeId" element={<AdminLayout />}>
                        <Route index element={<CollegeOverview />} />
                        <Route path="floor/:floorId" element={<FloorDashboard />} />
                        <Route path="floor/:floorId/corridor/:legacyId" element={<Navigate to=".." replace />} />
                        <Route path="building/:buildingId">
                            <Route index element={<Navigate to=".." replace />} />
                            <Route path=":floorId" element={<FloorDashboard />} />
                            <Route path=":floorId/corridor/:legacyId" element={<Navigate to=".." replace />} />
                            <Route path="floor/:floorId" element={<FloorDashboard />} />
                            <Route path="floor/:floorId/corridor/:legacyId" element={<Navigate to=".." replace />} />
                        </Route>
                    </Route>
                    <Route path="/insights-studio" element={<InsightsStudio />} />
                    <Route path="/insights-studio/solo" element={<InsightBuilderPage type="solo" title="Solo Insight" />} />
                    <Route path="/insights-studio/comparison" element={<InsightBuilderPage type="comparison" title="Comparison Insight" />} />
                    <Route path="/team" element={<TeamPage />} />
                    <Route path="/institutes" element={<CheckItAdminRoute><SystemAdminLayout /></CheckItAdminRoute>}>
                        <Route index element={<InstitutesPage />} />
                        <Route path="new" element={<NewOrganizationPage />} />
                        <Route path="team" element={<SystemAdminTeamPage />} />
                        <Route path="archived" element={<InstitutesPage archived />} />
                        <Route path="activity" element={<SystemAdminActivityPage />} />
                        <Route path="banners" element={<BannersPage />} />
                        <Route path="banners/new" element={<BannerEditorPage />} />
                        <Route path="banners/:bannerId" element={<BannerEditorPage />} />
                    </Route>

                    {/* ------------------- STATIC PAGES ------------------- */}
                    <Route path="/resources" element={<div className={styles.centeredPageShell}><Resources/></div>} />
                    <Route path="/terms" element={<div className={styles.centeredPageShell}><Terms/></div>} />
                    <Route path="/privacy" element={<div className={styles.centeredPageShell}><Privacy/></div>} />
                    <Route path="/contact" element={<div className={styles.centeredPageShell}><Contact/></div>} />

                    {/* ------------------- AUTHENTICATION ------------------- */}
                    <Route path="/login" element={<SignInPage isLoggedIn={isLoggedIn} setIsLoggedIn={setIsLoggedIn} />} />
                    <Route path="/signup" element={<CreateAccount setIsLoggedIn={setIsLoggedIn} />} />
                    <Route path="/create-account" element={<CreateAccount setIsLoggedIn={setIsLoggedIn} />} />
                    <Route path="/verify" element={<SignInPage isLoggedIn={isLoggedIn} setIsLoggedIn={setIsLoggedIn} />} />
                    <Route path="/mfa" element={<MfaPage />} />
                    <Route path="/security" element={<MfaPage />} />
                    <Route path="/forgot-password" element={<ForgotPassword />} />
                    <Route path="/set-password" element={<SetPassword setIsLoggedIn={setIsLoggedIn} />} />
                    <Route path="/reset-password" element={<SetPassword setIsLoggedIn={setIsLoggedIn} />} />

                </Routes>
                </Suspense>
            </div>
        </div>
    );

    return isAdminRoute
        ? <AnalyticsAccessRoute isLoggedIn={isLoggedIn}>{isSystemAdminRoute ? shell : <PortalBannersProvider><DashboardLoadingBoundary fullPage pageKey={location} header={<AdminHeader />}>{shell}</DashboardLoadingBoundary></PortalBannersProvider>}</AnalyticsAccessRoute>
        : shell;
}

function AppSession() {
    const [isLoggedIn, setIsLoggedIn] = useState(false);
    const [authReady, setAuthReady] = useState(() => !supabase);
    const [sessionIdentity, setSessionIdentity] = useState(null);
    const [callbackApproved, setCallbackApproved] = useState(() => !supabaseEmailCallback.tokenHash || supabaseEmailCallback.error || supabaseEmailCallback.redirectPath === '/create-account');

    useEffect(() => {
        if (!supabase) {
            return undefined;
        }

        if (!callbackApproved) return;
        const callbackNeedsRedirect = Boolean(supabaseAuthRedirectPath && window.location.pathname !== supabaseAuthRedirectPath);
        let active = true;
        let authEventReceived = false;
        let resolvingCallback = supabaseEmailCallback.hasCallback;
        resolveEmailCallback(supabase, supabaseEmailCallback).then(({ data, error }) => {
            if (!active) return;
            // getSession waits for URL parsing AND session persistence. Redirecting
            // earlier can unload the page between hash clearing and storage.
            if (callbackNeedsRedirect) {
                window.location.replace(supabaseAuthRedirectPath);
                return;
            }
            if (supabaseEmailCallback.hasCallback) {
                window.history.replaceState(window.history.state, '', supabaseAuthRedirectPath);
            }
            resolvingCallback = false;
            if (authEventReceived) return;
            setSessionIdentity(data?.session?.user?.id || null);
            setIsLoggedIn(!error && Boolean(data?.session));
            setAuthReady(true);
        }).catch(error => {
            if (!active) return;
            if (supabaseEmailCallback.hasCallback) {
                const notice = ['invite_expired', 'invite_invalid', 'reset_expired', 'reset_invalid'].includes(error?.message)
                    ? error.message : supabaseEmailCallback.failureNotice;
                void leavePortal(supabase, () => window.location.replace(`/login?notice=${notice}`));
                return;
            }
            if (authEventReceived) return;
            setIsLoggedIn(false);
            setAuthReady(true);
        });

        const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
            if (event === 'SIGNED_OUT' || event === 'SIGNED_IN') clearPortalCache();
            if (!active) return;
            // Keep the shell hidden until the callback has been persisted and routed.
            if (resolvingCallback || callbackNeedsRedirect) return;
            authEventReceived = true;
            // Preserve the setup screen during its final local sign-out. A new
            // account identity still remounts it; private routes still reset.
            const passwordSetupRoute = ['/signup', '/create-account', '/set-password', '/reset-password']
                .includes(window.location.pathname.replace(/\/+$/, ''));
            // A fresh password sign-in must finish navigation before the login
            // entry gate can remount and mistake it for an abandoned session.
            const signInRoute = ['/login', '/verify'].includes(window.location.pathname.replace(/\/+$/, ''));
            setSessionIdentity(current => signInRoute || (!session?.user?.id && passwordSetupRoute)
                ? current : session?.user?.id || null);
            setIsLoggedIn(Boolean(session));
            setAuthReady(true);
        });

        return () => {
            active = false;
            authListener.subscription.unsubscribe();
        };
    }, [callbackApproved]);

    if (!callbackApproved) return <EmailLinkConfirmation callback={supabaseEmailCallback} onContinue={() => setCallbackApproved(true)} />;
    if (!authReady) {
        return <div className={styles.appLayout} />;
    }

    return <AppShell key={sessionIdentity} isLoggedIn={isLoggedIn} setIsLoggedIn={setIsLoggedIn} />;
}

// A data router lets the report editor protect browser Back as well as app links.
const appRouter = createBrowserRouter([{ path: '*', element: <AppSession /> }]);
if (import.meta.hot) import.meta.hot.dispose(() => appRouter.dispose());

function App() {
    return <RouterProvider router={appRouter} />;
}

export default App;
