import React, { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import supabase from '../../helper/SupabaseClients';
import { usePortalProfile } from '../../../lib/portalProfile.js';
import { fetchAdminActivity, ACTIVITY_LABELS } from '../../../lib/systemAdminOperations.js';
import styles from './InstitutesPage.module.css';

export default function SystemAdminActivityPage() {
  const profile = usePortalProfile(); const generation = useRef(0); const pending = useRef(false);
  const [query, setQuery] = useState(''); const [search, setSearch] = useState(''); const [entries, setEntries] = useState([]); const [cursor, setCursor] = useState(null);
  const [loading, setLoading] = useState(true); const [moreLoading, setMoreLoading] = useState(false); const [error, setError] = useState(''); const [authAvailable, setAuthAvailable] = useState(true); const [authHasRecords, setAuthHasRecords] = useState(true); const [attempt, setAttempt] = useState(0);
  useEffect(() => { const timer = window.setTimeout(() => setSearch(query.trim()), 250); return () => window.clearTimeout(timer); }, [query]);
  useEffect(() => {
    const current = ++generation.current; pending.current = false;
    if (profile?.role !== 'checkit_admin') return;
    setLoading(true); setEntries([]); setError(''); setCursor(null); setMoreLoading(false);
    void fetchAdminActivity(supabase, { search }).then(data => { if (generation.current === current) { setEntries(data.entries); setCursor(data.next_cursor); setAuthAvailable(data.auth_history_available); setAuthHasRecords(data.auth_history_has_records !== false); } })
      .catch(failure => { if (generation.current === current) setError(failure.message); }).finally(() => { if (generation.current === current) setLoading(false); });
    const counter = generation;
    return () => { counter.current++; };
  }, [profile?.id, profile?.role, search, attempt]);
  const loadMore = async () => {
    if (pending.current || !cursor) return; const current = generation.current; pending.current = true; setMoreLoading(true); setError('');
    try { const data = await fetchAdminActivity(supabase, { search, cursor }); if (generation.current === current) { setEntries(previous => [...previous, ...data.entries.filter(entry => !previous.some(old => old.key === entry.key))]); setCursor(data.next_cursor); } }
    catch (failure) { if (generation.current === current) setError(failure.message); }
    finally { if (generation.current === current) { pending.current = false; setMoreLoading(false); } }
  };
  if (profile?.role !== 'checkit_admin') return null;
  return <main className={styles.page} aria-labelledby="activity-title" data-page-loading={loading}><header className={styles.header}><h1 id="activity-title">Activity history</h1><p className={styles.subtitle}>Admin changes and sign-in history</p></header>
    <div className={styles.toolbar}><label className={styles.search}><Search size={17} aria-hidden="true" /><input type="search" aria-label="Search activity" placeholder="Search people or activity" maxLength={150} value={query} onChange={event => setQuery(event.target.value)} /></label></div>
    {error && <p role="alert" className={styles.formError}>{error}</p>}
    {loading ? <p className={styles.empty} role="status">Loading activity…</p> : <>
      {!entries.length && !error && <p className={styles.empty}>No recorded activity matches your search.</p>}
      {!!entries.length && <div className={styles.tableScroll}><table className={`${styles.table} ${styles.activityTable}`}><thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">Activity</th><th scope="col">Organization or member</th></tr></thead><tbody>{entries.map(entry => <tr key={entry.key}><td><time dateTime={entry.occurred_at}>{new Date(entry.occurred_at).toLocaleString()}</time></td><td><span className={styles.name}>{entry.actor_name || entry.actor_email || (entry.actor_id ? 'Former member' : 'System')}</span>{entry.actor_name && entry.actor_email && <span className={styles.metricLabel}>{entry.actor_email}</span>}</td><td>{ACTIVITY_LABELS[entry.action] || 'Updated access'}<span className={styles.metricLabel}>{entry.source === 'supabase_auth' ? 'Supabase Auth' : 'Platform'}</span></td><td className={styles.name}>{entry.subject_name || '—'}{entry.details?.previous_role && entry.details?.role && <span className={styles.metricLabel}>{String(entry.details.previous_role).replaceAll('_', ' ')} → {String(entry.details.role).replaceAll('_', ' ')}</span>}</td></tr>)}</tbody></table></div>}
      {cursor && <div className={styles.formActions}><button type="button" className={styles.quietAction} onClick={() => void loadMore()} disabled={moreLoading}>{moreLoading ? 'Loading…' : 'Load more'}</button></div>}
      {error && !entries.length && <button type="button" className={styles.quietAction} onClick={() => setAttempt(value => value + 1)}>Try again</button>}
      {authAvailable && !authHasRecords && <p className={styles.historyNote} role="status">No retained Auth audit records are available for this project. Check Supabase’s database audit logging setting to record future sign-ins.</p>}
      <p className={styles.historyNote}>Admin change tracking starts with this release. {authAvailable ? 'Auth history shows retained events for current platform members. A sign-in event does not necessarily indicate a completed sign-in.' : 'Auth history is unavailable. Enable database audit logging in Supabase to include it.'} <a href="https://supabase.com/docs/guides/auth/audit-logs" target="_blank" rel="noreferrer">About Auth audit logs</a></p>
    </>}
  </main>;
}
