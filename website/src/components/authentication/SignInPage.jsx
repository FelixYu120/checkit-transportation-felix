import React, { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import Login from './Login.jsx';
import supabase from '../helper/SupabaseClients';
import { DEFAULT_ADMIN_ROUTE } from '../admin/routing/AdminRouteUtils.jsx';
import { readMfaStatus, needsMfa } from './mfa.js';
import { signOutAccount } from './signOut.js';
import { clearPortalCache } from './portalExit.js';
import styles from './LoginPage.module.css';

export default function SignInPage({ isLoggedIn, setIsLoggedIn }) {
    const [access, setAccess] = useState(() => isLoggedIn ? 'checking' : 'login');
    // Preserve the credential form across its own SIGNED_IN event until Login
    // finishes navigating. Only a session already present on entry is checked.
    if (!isLoggedIn && access !== 'login') setAccess('login');

    useEffect(() => {
        let active = true;
        if (!isLoggedIn || access !== 'checking') return () => { active = false; };
        const check = async () => {
            try {
                const status = await readMfaStatus(supabase);
                if (!active) return;
                if (status.ready && !needsMfa(status)) {
                    setAccess('portal');
                    return;
                }
                // Reopening Sign in starts a new attempt. An abandoned password
                // or email-setup session must not resume its authenticator step.
                await signOutAccount(supabase, { scope: 'local' });
                clearPortalCache();
                if (!active) return;
                setAccess('login');
                setIsLoggedIn(false);
            } catch {
                if (active) setAccess('error');
            }
        };
        void check();
        return () => { active = false; };
    }, [isLoggedIn, setIsLoggedIn, access]);

    if (!isLoggedIn || access === 'login') return <Login setIsLoggedIn={setIsLoggedIn} />;
    if (access === 'portal') return <Navigate to={DEFAULT_ADMIN_ROUTE} replace />;
    return <main className={styles.page} aria-label="Sign in">
        <div className={styles.card}>
            {access === 'error' ? <>
                <p className={styles.errorMessage} role="alert">Sign-in could not be restarted. Please try again.</p>
                <button className={styles.submitButton} type="button" onClick={() => setAccess('checking')}>Try again</button>
            </> : <p role="status">Opening sign in…</p>}
        </div>
    </main>;
}
