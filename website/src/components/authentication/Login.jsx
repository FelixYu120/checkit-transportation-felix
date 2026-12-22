import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import styles from './LoginPage.module.css';
import { EMAIL_LINK_MESSAGES } from './authRedirect.js';
import supabase from '../helper/SupabaseClients'; 
import { LOCAL_SIGN_OUT_MESSAGE } from './signOut.js';
import { passwordCooldownUntil, formatPasswordCooldown } from './passwordCooldown.js';
import { DEFAULT_ADMIN_ROUTE } from '../admin/routing/AdminRouteUtils.jsx';

const AUTOFILL_PREFIX = 'checkit-transportation';

const parseAutofillUsername = (value) => {
    const text = String(value || '').trim();
    const prefix = `${AUTOFILL_PREFIX}:`;
    return text.startsWith(prefix) ? text.slice(prefix.length) : text;
};

function Login({ setIsLoggedIn }) {
    const navigate = useNavigate();
    const formRef = useRef(null);
    const submitting = useRef(false);
    
    const [email, setEmail] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [errorMessage, setErrorMessage] = useState(() => EMAIL_LINK_MESSAGES[new URLSearchParams(window.location.search).get('notice')] || '');
    const [loading, setLoading] = useState(false);
    const [cooldown, setCooldown] = useState(null);
    const [now, setNow] = useState(Date.now);
    const cooldownSeconds = cooldown?.email === parseAutofillUsername(email).toLowerCase()
        ? Math.max(0, Math.ceil((cooldown.until - now) / 1000)) : 0;
    const displayError = cooldownSeconds > 0 ? 'Too many failed sign-in attempts. Please wait before trying again.' : errorMessage;
    const locallySignedOut = new URLSearchParams(window.location.search).get('signedOut') === 'local';

    useEffect(() => {
        const clearForm = () => {
            const fields = formRef.current?.elements;
            const username = fields?.namedItem(`${AUTOFILL_PREFIX}-username`);
            const passwordInput = fields?.namedItem(`${AUTOFILL_PREFIX}-password`);
            // Browser history can restore DOM values without changing React state.
            if (username) username.value = '';
            if (passwordInput) {
                passwordInput.value = '';
                passwordInput.type = 'password';
            }
            setEmail('');
            setShowPassword(false);
        };
        const restorePage = event => {
            if (event.persisted) clearForm();
        };
        const listener = supabase?.auth.onAuthStateChange(event => {
            if (event === 'SIGNED_OUT') clearForm();
        });
        window.addEventListener('pagehide', clearForm);
        window.addEventListener('pageshow', restorePage);
        return () => {
            window.removeEventListener('pagehide', clearForm);
            window.removeEventListener('pageshow', restorePage);
            listener?.data?.subscription?.unsubscribe();
        };
    }, []);

    useEffect(() => {
        if (!cooldown) return;
        const timer = setInterval(() => {
            const time = Date.now();
            setNow(time);
            if (time >= cooldown.until) setCooldown(null);
        }, 1000);
        return () => clearInterval(timer);
    }, [cooldown]);

    const togglePasswordVisibility = (event) => {
        // Preserve values filled by a password manager without React input events.
        const fields = event.currentTarget.form?.elements;
        setEmail(parseAutofillUsername(fields?.namedItem('checkit-transportation-username')?.value ?? email));
        setShowPassword(current => !current);
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (submitting.current) return;
        setErrorMessage('');

        if (!supabase) {
            setErrorMessage('Sign-in is not configured. Please contact an administrator.');
            return;
        }

        // Some password managers fill the DOM without dispatching React input events.
        const form = e.currentTarget;
        const loginEmail = parseAutofillUsername(form.elements.namedItem('checkit-transportation-username')?.value ?? email);
        const loginPassword = form.elements.namedItem('checkit-transportation-password')?.value ?? '';
        if (!loginEmail || !loginPassword) {
            setErrorMessage('Enter your email address and password.');
            return;
        }
        setEmail(loginEmail);
        const identity = loginEmail.toLowerCase();
        if (cooldown?.email === identity && cooldown.until > Date.now()) return;

        const showSignInError = error => {
            const time = Date.now();
            const until = passwordCooldownUntil(error, time);
            if (until) {
                setNow(time);
                setCooldown({ email: identity, until });
            } else {
                setErrorMessage(error?.message || 'Something went wrong. Please try again.');
            }
        };
        submitting.current = true;
        setLoading(true);

        try {
            // Standard Email & Password Login
            const { data, error } = await supabase.auth.signInWithPassword({
                email: loginEmail,
                password: loginPassword
            });

            if (error) {
                showSignInError(error);
            } else if (!data?.session?.access_token || !data?.session?.user?.id) {
                setErrorMessage('Sign-in could not be confirmed. Please try again.');
            } else {
                setCooldown(null);
                // The protected Analytics route checks membership, account
                // readiness and any required authenticator verification.
                setIsLoggedIn?.(true);
                navigate(DEFAULT_ADMIN_ROUTE, { replace: true });
                return;
            }
        } catch (err) {
            showSignInError(err);
        } finally {
            submitting.current = false;
            setLoading(false);
        }
    };

    return (
        <main className={styles.page} aria-labelledby="login-title">
            <div className={styles.card}>
                <div className={styles.brandRow}>
                    <a href="https://checkit.dev" aria-label="CheckIt home" className={styles.logoLink}>
                        <img src="/checkit-logo.png" alt="CheckIt" className={styles.logo} />
                    </a>
                    <span className={styles.productName}>Transportation</span>
                </div>
                <h1 id="login-title" className={styles.title}>Sign in</h1>

                {locallySignedOut && <div className={styles.successMessage} role="status">{LOCAL_SIGN_OUT_MESSAGE}</div>}

                {displayError && <div id="login-error" className={styles.errorMessage} role="alert">{displayError}</div>}

                <form
                    ref={formRef}
                    id="checkit-transportation-login-form"
                    name="checkit-transportation-login-form"
                    action="/transportation-login"
                    method="post"
                    className={styles.form}
                    autoComplete="on"
                    aria-label="Sign in to Transportation"
                    aria-busy={loading}
                    aria-describedby={displayError ? 'login-error' : undefined}
                    onSubmit={handleSubmit}
                >
                    <div className={styles.fieldGroup}>
                        <label htmlFor="transportation-login-email">Email address</label>
                        <input
                            id="transportation-login-email"
                            name="checkit-transportation-username"
                            className={styles.input}
                            type="email"
                            value={email}
                            placeholder="name@organization.com"
                            autoComplete="section-checkit-transportation username"
                            autoCapitalize="none"
                            spellCheck={false}
                            required
                            onChange={(event) => setEmail(parseAutofillUsername(event.target.value))}
                        />
                    </div>
                    <div className={styles.fieldGroup}>
                        <div className={styles.passwordLabelRow}>
                            <label htmlFor="transportation-login-password">Password</label>
                            <Link to="/forgot-password" className={styles.textLink}>Forgot password?</Link>
                        </div>
                        <div className={styles.passwordField}>
                            <input
                                id="transportation-login-password"
                                name="checkit-transportation-password"
                                className={`${styles.input} ${styles.passwordInput}`}
                                type={showPassword ? 'text' : 'password'}
                                defaultValue=""
                                placeholder="Enter your password"
                                autoComplete="section-checkit-transportation current-password"
                                required
                            />
                            <button
                                type="button"
                                className={styles.passwordToggle}
                                onClick={togglePasswordVisibility}
                                aria-label={showPassword ? 'Hide password' : 'Show password'}
                                aria-pressed={showPassword}
                            >
                                {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                            </button>
                        </div>
                    </div>
                    <button type="submit" className={styles.submitButton} disabled={loading || cooldownSeconds > 0}>
                        {loading ? 'Signing in…' : cooldownSeconds > 0 ? `Try again in ${formatPasswordCooldown(cooldownSeconds)}` : 'Sign in'}
                    </button>
                </form>
                <p className={styles.accessPrompt}>
                    Don't have an account? <Link to="/contact" className={styles.textLink}>Request access</Link>
                </p>
                <a className={styles.backLink} href="https://checkit.dev">Back to CheckIt</a>
            </div>
        </main>
    );
}

export default Login;
