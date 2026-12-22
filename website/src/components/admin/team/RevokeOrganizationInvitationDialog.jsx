import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import supabase from '../../helper/SupabaseClients';
import { usePortalProfile } from '../../../lib/portalProfile.js';
import { revokeOrganizationInvitation } from './OrganizationInvitations.js';
import styles from '../pages/InstitutesPage.module.css';

export default function RevokeOrganizationInvitationDialog({ instituteId, invitation, onClose, onRevoked, onInvalidated }) {
  const profile = usePortalProfile();
  const dialog = useRef(null);
  const active = useRef(false);
  const pending = useRef(false);
  const [stale, setStale] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (profile?.role === 'checkit_admin' && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [profile?.role]);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const close = () => { if (!pending.current) onClose(); };
  const canRevoke = !stale && invitation.id !== profile?.id && confirmation.trim().toLowerCase() === invitation.email.toLowerCase();
  const submit = async event => {
    event.preventDefault();
    if (!canRevoke || pending.current || profile?.role !== 'checkit_admin') return;
    pending.current = true; setSaving(true); setError('');
    try {
      const result = await revokeOrganizationInvitation(supabase, instituteId, invitation, confirmation);
      if (active.current) await onRevoked(result);
    } catch (failure) { if (active.current) { setError(failure.message || 'The invitation could not be revoked.'); if (failure.code === 'INVITATION_CHANGED') { setStale(true); onInvalidated?.(); } } }
    finally { pending.current = false; if (active.current) setSaving(false); }
  };
  if (profile?.role !== 'checkit_admin') return null;
  return <dialog ref={dialog} className={styles.removalDialog} aria-labelledby="invitation-revoke-title" aria-describedby="invitation-revoke-description"
    onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close();
    }}>
    <form onSubmit={submit} aria-busy={saving}>
      <div className={styles.dialogHeader}>
        <h2 id="invitation-revoke-title">Revoke invitation?</h2>
        <button type="button" className={styles.closeDialog} aria-label="Close invitation confirmation" onClick={close} disabled={saving}><X size={18} aria-hidden="true" /></button>
      </div>
      <p className={styles.dialogOrganization}>{invitation.full_name || invitation.email}</p>
      <p className={styles.secondary}>{invitation.email}</p>
      <p id="invitation-revoke-description" className={styles.removalDescription}>Cancel this signup invitation.</p>
      {!stale && <label className={styles.formField} htmlFor="invitation-revoke-email">
        <span>Type <strong>{invitation.email}</strong> to confirm.</span>
        <input id="invitation-revoke-email" name="invitation-confirmation" aria-label="Invitation email confirmation" autoComplete="off" spellCheck={false} autoFocus
          value={confirmation} onChange={event => setConfirmation(event.target.value)} disabled={saving} />
      </label>}
      {error && <p className={styles.formError} role="alert">{error}</p>}
      <div className={styles.formActions}>
        <button type="button" className={styles.cancelButton} onClick={close} disabled={saving}>Cancel</button>
        <button type="submit" className={styles.removeButton} disabled={!canRevoke || saving}>{saving ? 'Revoking…' : 'Revoke'}</button>
      </div>
    </form>
  </dialog>;
}
