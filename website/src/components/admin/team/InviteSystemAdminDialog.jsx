import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import supabase from '../../helper/SupabaseClients';
import { usePortalProfile } from '../../../lib/portalProfile.js';
import { fetchSystemAdminInvitationSetup, inviteSystemAdmin } from './SystemAdminData.js';
import { parseInviteEmails, sendInviteBatch } from './TeamManagement.js';
import styles from '../pages/InstitutesPage.module.css';

export default function InviteSystemAdminDialog({ onClose, onInvited }) {
  const profile = usePortalProfile();
  const dialog = useRef(null);
  const pending = useRef(false);
  const active = useRef(false);
  const [setup, setSetup] = useState(null);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState('');
  const [emails, setEmails] = useState('');
  const [institution, setInstitution] = useState('');
  const [saving, setSaving] = useState(false);
  const [results, setResults] = useState([]);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (profile?.role !== 'checkit_admin') return;
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
    let current = true; active.current = true;
    setChecking(true); setError(''); setSetup(null);
    void fetchSystemAdminInvitationSetup(supabase).then(data => {
      if (!current) return;
      setSetup(data); setInstitution(data.institutions.some(row => row.institute_id === data.assignedInstitute) ? data.assignedInstitute : '');
    }).catch(failure => { if (current) setError(failure.message || 'Invitation setup could not load.'); })
      .finally(() => { if (current) setChecking(false); });
    return () => { current = false; active.current = false; };
  }, [profile?.id, profile?.role, attempt]);
  const close = () => { if (!pending.current) onClose(); };
  const submit = async event => {
    event.preventDefault();
    if (pending.current || !setup || !institution || profile?.role !== 'checkit_admin') return;
    let recipients;
    try { recipients = parseInviteEmails(emails); } catch (failure) { setError(failure.message); return; }
    pending.current = true; setSaving(true); setError(''); setResults([]);
    try {
      const deliveries = await sendInviteBatch(options => inviteSystemAdmin(supabase, options), recipients, { assigned_institute: institution });
      if (!active.current) return;
      setResults(deliveries);
      const unsent = deliveries.filter(result => !result.sent).map(result => result.email);
      setEmails(unsent.join('\n'));
      if (deliveries.some(result => result.sent)) onInvited();
    } catch (failure) { if (active.current) setError(failure.message || 'Invitations could not be confirmed.'); }
    finally { pending.current = false; if (active.current) setSaving(false); }
  };
  if (profile?.role !== 'checkit_admin') return null;
  return <dialog ref={dialog} className={styles.removalDialog} aria-labelledby="invite-system-admin-title"
    onCancel={event => { event.preventDefault(); close(); }} onClick={event => {
      if (event.target !== event.currentTarget) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close();
    }}>
    <form onSubmit={submit} aria-busy={checking || saving}>
      <div className={styles.dialogHeader}><h2 id="invite-system-admin-title">Invite system admins</h2><button type="button" className={styles.closeDialog} aria-label="Close invitation" onClick={close} disabled={saving}><X size={18} aria-hidden="true" /></button></div>
      {checking && <p role="status">Loading invitations…</p>}
      {setup && <div className={styles.inviteFields}>
        <label className={styles.formField}>Email addresses<textarea autoFocus aria-label="Email addresses" value={emails} onChange={event => setEmails(event.target.value)} placeholder="name@checkit.com" disabled={saving} required /></label>
        <label className={styles.formField}>Home organization<select aria-label="Home organization" value={institution} onChange={event => setInstitution(event.target.value)} disabled={saving} required><option value="">Select an organization</option>{setup.institutions.map(row => <option key={row.institute_id} value={row.institute_id}>{row.full_name}</option>)}</select></label>
      </div>}
      {error && <p role="alert" className={styles.formError}>{error}</p>}
      {!checking && !setup && <button type="button" className={styles.quietAction} onClick={() => setAttempt(value => value + 1)}>Try again</button>}
      {!!results.length && <ul className={styles.inviteResults} aria-label="Invitation results" aria-live="polite">{results.map(result => <li key={result.email}>{result.email}: {result.sent ? 'Invitation sent' : result.error}</li>)}</ul>}
      <div className={styles.formActions}><button type="button" className={styles.cancelButton} onClick={close} disabled={saving}>Close</button><button type="submit" className={styles.createButton} disabled={saving || checking || !setup || !institution || !emails.trim()}>{saving ? 'Sending…' : 'Send invitations'}</button></div>
    </form>
  </dialog>;
}
