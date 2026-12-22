import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import supabase from '../../helper/SupabaseClients';
import { usePortalProfile } from '../../../lib/portalProfile.js';
import { fetchOrganizationInvitationSetup, inviteOrganizationMember } from './OrganizationInvitations.js';
import { GroupDropdown, ScopeLocationPicker } from './TeamGroups.jsx';
import { parseInviteEmails, sendInviteBatch } from './TeamManagement.js';
import styles from '../pages/InstitutesPage.module.css';

export default function InviteOrganizationMembersDialog({ organization, onClose, onInvited }) {
  const profile = usePortalProfile();
  const dialog = useRef(null);
  const pending = useRef(false);
  const active = useRef(false);
  const [setup, setSetup] = useState(null);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState('');
  const [emails, setEmails] = useState('');
  const [roleValue, setRoleValue] = useState('');
  const [access, setAccess] = useState({ access_mode: 'all', locations: [], groupsText: '' });
  const [saving, setSaving] = useState(false);
  const [results, setResults] = useState([]);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (profile?.role !== 'checkit_admin') return;
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
    let current = true; active.current = true;
    setChecking(true); setError(''); setSetup(null);
    void fetchOrganizationInvitationSetup(supabase, organization.institute_id).then(data => {
      if (!current) return;
      setSetup(data); setRoleValue(''); setAccess({ access_mode: data.canGrantAll ? 'all' : 'selected', locations: [], groupsText: '' });
    }).catch(failure => { if (current) setError(failure.message || 'Invitation setup could not load.'); })
      .finally(() => { if (current) setChecking(false); });
    return () => { current = false; active.current = false; };
  }, [profile?.id, profile?.role, organization.institute_id, attempt]);
  const close = () => { if (!pending.current) onClose(); };
  const submit = async event => {
    event.preventDefault();
    if (pending.current || !setup || !roleValue || profile?.role !== 'checkit_admin') return;
    let recipients;
    try { recipients = parseInviteEmails(emails); } catch (failure) { setError(failure.message); return; }
    pending.current = true; setSaving(true); setError(''); setResults([]);
    try {
      const deliveries = await sendInviteBatch(options => inviteOrganizationMember(supabase, organization.institute_id, options), recipients, { roleValue, access });
      if (!active.current) return;
      setResults(deliveries);
      const unsent = deliveries.filter(result => !result.sent).map(result => result.email);
      setEmails(unsent.join('\n'));
      if (deliveries.some(result => result.sent)) await onInvited();
    } catch (failure) { if (active.current) setError(failure.message || 'Invitations could not be confirmed.'); }
    finally { pending.current = false; if (active.current) setSaving(false); }
  };
  if (profile?.role !== 'checkit_admin') return null;
  return <dialog ref={dialog} className={styles.removalDialog} aria-labelledby="invite-organization-members-title"
    onCancel={event => { event.preventDefault(); close(); }} onClick={event => {
      if (event.target !== event.currentTarget) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close();
    }}>
    <form onSubmit={submit} aria-busy={checking || saving}>
      <div className={styles.dialogHeader}><h2 id="invite-organization-members-title">Invite members</h2><button type="button" className={styles.closeDialog} aria-label="Close invitation" onClick={close} disabled={saving}><X size={18} aria-hidden="true" /></button></div>
      <p className={styles.dialogOrganization}>{organization.full_name}</p>
      {checking && <p role="status">Loading invitations…</p>}
      {setup && <div className={styles.inviteFields}>
        <label className={styles.formField}>Email addresses<textarea autoFocus aria-label="Email addresses" value={emails} onChange={event => setEmails(event.target.value)} placeholder="name@organization.com" disabled={saving} required /></label>
        <label className={styles.formField}>Role<select aria-label="Member role" value={roleValue} onChange={event => setRoleValue(event.target.value)} disabled={saving} required><option value="">Choose a role</option>{setup.roles.map(role => <option key={role.value} value={role.value}>{role.label}</option>)}</select></label>
        <label className={styles.formField}>Location access<select aria-label="Location access" value={access.access_mode} onChange={event => setAccess(current => ({ ...current, access_mode: event.target.value, locations: [] }))} disabled={saving || Boolean(access.groupsText)}><option value="all" disabled={!setup.canGrantAll}>All locations in this organization</option><option value="selected">Selected locations</option></select></label>
        {!access.groupsText && access.access_mode === 'selected' && <fieldset className={styles.inviteLocationFields} disabled={saving}><legend>Choose locations</legend><ScopeLocationPicker key={organization.institute_id} available={setup.locations} value={access} onChange={setAccess} disabled={saving} platform="traffic" /></fieldset>}
        <GroupDropdown options={setup.groups} value={access} onChange={setAccess} disabled={saving} label="Invite group" />
      </div>}
      {error && <p role="alert" className={styles.formError}>{error}</p>}
      {!checking && !setup && <button type="button" className={styles.quietAction} onClick={() => setAttempt(value => value + 1)}>Try again</button>}
      {!!results.length && <ul className={styles.inviteResults} aria-label="Invitation results" aria-live="polite">{results.map(result => <li key={result.email}>{result.email}: {result.sent ? 'Invitation sent' : result.error}</li>)}</ul>}
      <div className={styles.formActions}><button type="button" className={styles.cancelButton} onClick={close} disabled={saving}>Close</button><button type="submit" className={styles.createButton} disabled={saving || checking || !setup || !roleValue || !emails.trim()}>{saving ? 'Sending…' : 'Send invitations'}</button></div>
    </form>
  </dialog>;
}
