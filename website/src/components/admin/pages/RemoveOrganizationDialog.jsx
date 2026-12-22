import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import supabase from '../../helper/SupabaseClients';
import { usePortalProfile } from '../../../lib/portalProfile.js';
import { reviewOrganizationRemoval, removeOrganization } from '../../../lib/organizationRemoval.js';
import styles from './InstitutesPage.module.css';

export default function RemoveOrganizationDialog({ organization, onClose, onRemoved }) {
  const profile = usePortalProfile();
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
        const result = await reviewOrganizationRemoval(supabase, organization.institute_id);
        if (current) setReview(result);
      } catch (failure) { if (current) setError(failure.message || 'The organization could not be checked.'); }
      finally { if (current) setChecking(false); }
    })();
    return () => { current = false; active.current = false; };
  }, [organization.institute_id, profile?.id, profile?.role, attempt]);
  const close = () => { if (!pending.current) onClose(); };
  const canRemove = review?.can_remove && !checking && !stale && confirmation === review.confirmation_name;
  const submit = async event => {
    event.preventDefault();
    if (!canRemove || pending.current || profile?.role !== 'checkit_admin') return;
    pending.current = true; setSaving(true); setError('');
    try {
      const result = await removeOrganization(supabase, review, confirmation);
      if (active.current) onRemoved(result.institute_id, review.confirmation_name);
    } catch (failure) {
      if (active.current) {
        setError(failure.message || 'Removal could not be confirmed.');
        if (failure.code === 'ORGANIZATION_CHANGED') setStale(true);
      }
    } finally { pending.current = false; if (active.current) setSaving(false); }
  };
  if (profile?.role !== 'checkit_admin') return null;
  return <dialog ref={dialog} className={styles.removalDialog} aria-labelledby="organization-remove-title" aria-describedby="organization-remove-description"
    onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close();
    }}>
    <form onSubmit={submit} aria-busy={checking || saving}>
      <div className={styles.dialogHeader}>
        <h2 id="organization-remove-title">Remove organization?</h2>
        <button type="button" className={styles.closeDialog} aria-label="Close removal confirmation" onClick={close} disabled={saving}><X size={18} aria-hidden="true" /></button>
      </div>
      <p className={styles.dialogOrganization}>{review?.confirmation_name || organization.full_name || organization.institute_id}</p>
      <p className={styles.secondary}>{organization.institute_id}</p>
      <p id="organization-remove-description" className={styles.removalDescription}>Only empty organizations can be removed.</p>
      {checking && <p role="status" className={styles.formHint}>Checking organization…</p>}
      {review && !review.can_remove && <div className={styles.removalBlocked} role="status">
        <p>This organization still has:</p>
        <ul>{review.blockers.map(blocker => <li key={blocker}>{blocker}</li>)}</ul>
      </div>}
      {review?.can_remove && !stale && <label className={styles.formField} htmlFor="organization-remove-name">
        <span>Type <strong>{review.confirmation_name}</strong> to confirm.</span>
        <input id="organization-remove-name" name="organization-confirmation" aria-label="Organization name confirmation" autoComplete="off" spellCheck={false} autoFocus
          value={confirmation} onChange={event => setConfirmation(event.target.value)} disabled={saving} />
      </label>}
      {error && <p className={styles.formError} role="alert">{error}</p>}
      {!checking && (!review || stale) && <button type="button" className={styles.checkAgain} onClick={() => setAttempt(value => value + 1)} disabled={saving}>Check again</button>}
      <div className={styles.formActions}>
        <button type="button" className={styles.cancelButton} onClick={close} disabled={saving}>Cancel</button>
        <button type="submit" className={styles.removeButton} disabled={!canRemove || saving}>{saving ? 'Removing…' : 'Remove'}</button>
      </div>
    </form>
  </dialog>;
}
