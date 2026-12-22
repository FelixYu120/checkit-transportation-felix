import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import supabase from '../../helper/SupabaseClients';
import { usePortalProfile } from '../../../lib/portalProfile.js';
import { reviewSystemAdminRemoval, removeSystemAdminMember } from './SystemAdminData.js';
import styles from '../pages/InstitutesPage.module.css';

export default function RemoveSystemAdminDialog({ member, onClose, onRemoved }) {
  const profile = usePortalProfile();
  const dialog = useRef(null);
  const active = useRef(false);
  const pending = useRef(false);
  const [review, setReview] = useState(null);
  const [confirmation, setConfirmation] = useState('');
  const [checking, setChecking] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (profile?.role === 'checkit_admin' && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [profile?.role]);
  useEffect(() => {
    if (profile?.role !== 'checkit_admin') return;
    let current = true;
    active.current = true;
    void (async () => {
      setChecking(true); setReview(null); setError(''); setConfirmation('');
      try {
        const result = await reviewSystemAdminRemoval(supabase, member.id);
        if (current) setReview(result);
      } catch (failure) { if (current) setError(failure.message || 'The team member could not be checked.'); }
      finally { if (current) setChecking(false); }
    })();
    return () => { current = false; active.current = false; };
  }, [member.id, profile?.id, profile?.role, attempt]);
  const close = () => { if (!pending.current) onClose(); };
  const canRemove = review && !checking && review.id !== profile?.id && confirmation === review.confirmation_name;
  const submit = async event => {
    event.preventDefault();
    if (!canRemove || pending.current || profile?.role !== 'checkit_admin') return;
    pending.current = true; setSaving(true); setError('');
    try {
      const result = await removeSystemAdminMember(supabase, review, confirmation);
      if (active.current) onRemoved(result.memberId, review.confirmation_name);
    } catch (failure) { if (active.current) setError(failure.message || 'The team member could not be removed.'); }
    finally { pending.current = false; if (active.current) setSaving(false); }
  };
  if (profile?.role !== 'checkit_admin') return null;
  return <dialog ref={dialog} className={styles.removalDialog} aria-labelledby="system-admin-remove-title" aria-describedby="system-admin-remove-description"
    onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close();
    }}>
    <form onSubmit={submit} aria-busy={checking || saving}>
      <div className={styles.dialogHeader}>
        <h2 id="system-admin-remove-title">Remove team member?</h2>
        <button type="button" className={styles.closeDialog} aria-label="Close member removal confirmation" onClick={close} disabled={saving}><X size={18} aria-hidden="true" /></button>
      </div>
      <p className={styles.dialogOrganization}>{review?.confirmation_name || member.full_name || member.email || 'System admin'}</p>
      {(review?.email || member.email) && <p className={styles.secondary}>{review?.email || member.email}</p>}
      <p id="system-admin-remove-description" className={styles.removalDescription}>Remove this member’s account and access.</p>
      {checking && <p role="status" className={styles.formHint}>Checking team member…</p>}
      {review && <label className={styles.formField} htmlFor="system-admin-remove-name">
        <span>Type <strong>{review.confirmation_name}</strong> to confirm.</span>
        <input id="system-admin-remove-name" name="member-confirmation" aria-label="Member name confirmation" autoComplete="off" spellCheck={false} autoFocus
          value={confirmation} onChange={event => setConfirmation(event.target.value)} disabled={saving} />
      </label>}
      {error && <p className={styles.formError} role="alert">{error}</p>}
      {!checking && !review && <button type="button" className={styles.checkAgain} onClick={() => setAttempt(value => value + 1)}>Check again</button>}
      <div className={styles.formActions}>
        <button type="button" className={styles.cancelButton} onClick={close} disabled={saving}>Cancel</button>
        <button type="submit" className={styles.removeButton} disabled={!canRemove || saving}>{saving ? 'Removing…' : 'Remove'}</button>
      </div>
    </form>
  </dialog>;
}
