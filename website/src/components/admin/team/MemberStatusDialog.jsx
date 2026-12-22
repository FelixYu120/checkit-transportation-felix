import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import supabase from '../../helper/SupabaseClients';
import { usePortalProfile } from '../../../lib/portalProfile.js';
import { reviewMemberStatus, setMemberSuspended } from '../../../lib/systemAdminOperations.js';
import styles from '../pages/InstitutesPage.module.css';

export default function MemberStatusDialog({ member, onClose, onChanged }) {
  const profile = usePortalProfile();
  const suspend = !member.suspended_at;
  const action = suspend ? 'Suspend' : 'Reactivate';
  const dialog = useRef(null);
  const pending = useRef(false);
  const active = useRef(false);
  const [review, setReview] = useState(null);
  const [confirmation, setConfirmation] = useState('');
  const [checking, setChecking] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [stale, setStale] = useState(false);
  useEffect(() => {
    if (profile?.role === 'checkit_admin' && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [profile?.role]);
  useEffect(() => {
    if (profile?.role !== 'checkit_admin') return;
    let current = true;
    active.current = true;
    void (async () => {
      setChecking(true); setReview(null); setError(''); setConfirmation(''); setStale(false);
      try {
        const result = await reviewMemberStatus(supabase, member.id);
        if (current) {
          setReview(result);
          if (suspend === Boolean(result.suspended_at)) {
            setError('Member status changed. Close this dialog and reload the member.');
            setStale(true);
          }
        }
      } catch (failure) { if (current) setError(failure.message || 'The member could not be checked.'); }
      finally { if (current) setChecking(false); }
    })();
    return () => { current = false; active.current = false; };
  }, [member.id, profile?.id, profile?.role, attempt, suspend]);
  const close = () => { if (!pending.current) onClose(); };
  const canSubmit = review && !review.is_self && suspend !== Boolean(review.suspended_at) && !checking && !stale && confirmation === review.confirmation_name;
  const submit = async event => {
    event.preventDefault();
    if (!canSubmit || pending.current || profile?.role !== 'checkit_admin') return;
    pending.current = true; setSaving(true); setError('');
    try {
      const result = await setMemberSuspended(supabase, review, confirmation, suspend);
      if (active.current) onChanged(result);
    } catch (failure) {
      if (active.current) {
        setError(failure.message || 'The change could not be confirmed.');
        if (failure.code === 'RECORD_CHANGED') setStale(true);
      }
    } finally { pending.current = false; if (active.current) setSaving(false); }
  };
  if (profile?.role !== 'checkit_admin') return null;
  return <dialog ref={dialog} className={styles.removalDialog} aria-labelledby="member-status-title" aria-describedby="member-status-description"
    onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close();
    }}>
    <form onSubmit={submit} aria-busy={checking || saving}>
      <div className={styles.dialogHeader}>
        <h2 id="member-status-title">{action} member?</h2>
        <button type="button" className={styles.closeDialog} aria-label="Close member confirmation" onClick={close} disabled={saving}><X size={18} aria-hidden="true" /></button>
      </div>
      <p className={styles.dialogOrganization}>{review?.confirmation_name || member.full_name || member.id}</p>
      <p className={styles.secondary}>{member.id}</p>
      <p id="member-status-description" className={styles.removalDescription}>{suspend ? 'Access will be paused. The account and its history will be kept.' : 'Access will resume with the member’s current permissions.'}</p>
      {checking && <p role="status" className={styles.formHint}>Checking member…</p>}
      {review && !review.is_self && suspend !== Boolean(review.suspended_at) && !stale && <label className={styles.formField} htmlFor="member-status-name">
        <span>Type <strong>{review.confirmation_name}</strong> to confirm.</span>
        <input id="member-status-name" name="member-status-confirmation" aria-label="Member name confirmation" autoComplete="off" spellCheck={false} autoFocus
          value={confirmation} onChange={event => setConfirmation(event.target.value)} disabled={saving} />
      </label>}
      {error && <p className={styles.formError} role="alert">{error}</p>}
      {!checking && (!review || stale) && <button type="button" className={styles.checkAgain} onClick={() => setAttempt(value => value + 1)} disabled={saving}>Check again</button>}
      <div className={styles.formActions}>
        <button type="button" className={styles.cancelButton} onClick={close} disabled={saving}>Cancel</button>
        <button type="submit" className={styles.createButton} disabled={!canSubmit || saving}>{saving ? (suspend ? 'Suspending…' : 'Reactivating…') : action}</button>
      </div>
    </form>
  </dialog>;
}
