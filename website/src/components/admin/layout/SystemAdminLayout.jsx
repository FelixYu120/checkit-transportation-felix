import DashboardLoadingBoundary from './DashboardLoadingBoundary.jsx';
import LoadingIndicator from '../controls/LoadingIndicator.jsx';
import React, { Suspense, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { Archive, Clock3, ArrowLeft, Building2, LogOut, Plus, UsersRound, Megaphone } from 'lucide-react';
import supabase from '../../helper/SupabaseClients';
import { signOutAccount } from '../../authentication/signOut.js';
import { clearPortalCache } from '../../authentication/portalExit.js';
import { DEFAULT_ADMIN_ROUTE } from '../routing/AdminRouteUtils';
import { usePortalProfile } from '../../../lib/portalProfile.js';
import styles from './SystemAdminLayout.module.css';

export default function SystemAdminLayout() {
  const profile = usePortalProfile();
  const location = useLocation();
  const [returnTo] = useState(() => location.state?.returnTo?.startsWith('/dashboard/')
    ? location.state.returnTo : DEFAULT_ADMIN_ROUTE);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState('');
  const signOutPending = useRef(false);
  const signOut = async () => {
    if (signOutPending.current) return;
    signOutPending.current = true;
    setSigningOut(true); setError('');
    try {
      const { remoteSignedOut } = await signOutAccount(supabase);
      clearPortalCache();
      window.location.replace(remoteSignedOut ? '/login' : '/login?signedOut=local');
    } catch {
      setError('Sign-out could not be confirmed. Try again.');
    } finally { signOutPending.current = false; setSigningOut(false); }
  };
  if (profile?.role !== 'checkit_admin') return null;
  const navigation = <aside className={styles.sidebar} aria-label="System admin">
      <Link to="/institutes" state={{ returnTo }} className={styles.brand} aria-label="CheckIt system admin home">
        <img src="/checkit-logo.png" alt="CheckIt" />
        <span className={styles.adminBadge}>Admin</span>
      </Link>
      <NavLink to="/institutes/new" state={{ returnTo }} className={styles.newOrganization}>
        <Plus size={16} aria-hidden="true" /><span>New organization</span>
      </NavLink>
      <nav className={styles.navigation} aria-label="System admin navigation">
        <NavLink to="/institutes" end state={{ returnTo }} className={({ isActive }) => `${styles.navItem} ${isActive ? styles.active : ''}`}>
          <Building2 size={18} aria-hidden="true" /><span>Organizations</span>
        </NavLink>
        <NavLink to="/institutes/team" state={{ returnTo }} className={({ isActive }) => `${styles.navItem} ${isActive ? styles.active : ''}`}>
          <UsersRound size={18} aria-hidden="true" /><span>Team</span>
        </NavLink>
        <NavLink to="/institutes/archived" state={{ returnTo }} className={({ isActive }) => `${styles.navItem} ${isActive ? styles.active : ''}`}><Archive size={18} aria-hidden="true" /><span>Archived organizations</span></NavLink>
        <NavLink to="/institutes/banners" state={{ returnTo }} className={({ isActive }) => `${styles.navItem} ${isActive ? styles.active : ''}`}><Megaphone size={18} aria-hidden="true" /><span>Banners</span></NavLink>
        <NavLink to="/institutes/activity" state={{ returnTo }} className={({ isActive }) => `${styles.navItem} ${isActive ? styles.active : ''}`}><Clock3 size={18} aria-hidden="true" /><span>Activity</span></NavLink>
      </nav>
      <div className={styles.footer}>
        <Link to={returnTo} className={styles.navItem} title="Back to app"><ArrowLeft size={17} aria-hidden="true" />Back to app</Link>
        <button type="button" className={styles.navItem} onClick={signOut} disabled={signingOut} title="Sign out">
          <LogOut size={17} aria-hidden="true" />{signingOut ? 'Signing out…' : 'Sign out'}
        </button>
        {error && <p className={styles.error} role="alert">{error}</p>}
      </div>
    </aside>;
  return <DashboardLoadingBoundary fullPage pageKey={location} header={navigation}
    layoutClassName={styles.shell} headerClassName={styles.navigationSlot}
    bodyClassName={styles.workspace} contentClassName={styles.workspaceContent}>
    <Suspense key={location.key} fallback={<LoadingIndicator label="Loading page" />}><Outlet /></Suspense>
  </DashboardLoadingBoundary>;
}
