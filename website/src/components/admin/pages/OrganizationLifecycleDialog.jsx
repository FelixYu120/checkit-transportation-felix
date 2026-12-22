import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import supabase from '../../helper/SupabaseClients';
import { usePortalProfile } from '../../../lib/portalProfile.js';
import { reviewOrganizationLifecycle, setOrganizationArchived } from '../../../lib/organizationLifecycle.js';
import styles from './InstitutesPage.module.css';

export default function OrganizationLifecycleDialog({ organization, onClose, onChanged }) {
  const profile = usePortalProfile();
  const archive = !organization.archived_at;
  const action = archive ? 'Archive' : 'Restore';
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
        const result = await reviewOrganizationLifecycle(supabase, organization.institute_id);
        if (current) {
          setReview(result);
          if (archive === Boolean(result.archived_at)) {
            setError('Organization status changed. Close this dialog and refresh Organizations.');
            setStale(true);
          }
        }
      } catch (failure) { if (current) setError(failure.message || 'The organization could not be checked.'); }
      finally { if (current) setChecking(false); }
    })();
    return () => { current = false; active.current = false; };
  }, [organization.institute_id, profile?.id, profile?.role, attempt, archive]);
  const close = () => { if (!pending.current) onClose(); };
  const canSubmit = review && archive !== Boolean(review.archived_at) && !checking && !stale && confirmation === review.confirmation_name;
  const submit = async event => {
    event.preventDefault();
    if (!canSubmit || pending.current || profile?.role !== 'checkit_admin') return;
    pending.current = true; setSaving(true); setError('');
    try {
      const result = await setOrganizationArchived(supabase, review, confirmation, archive);
      if (active.current) onChanged(result);
    } catch (failure) {
      if (active.current) {
        setError(failure.message || 'The change could not be confirmed.');
        if (failure.code === 'ORGANIZATION_CHANGED') setStale(true);
      }
    } finally { pending.current = false; if (active.current) setSaving(false); }
  };
  if (profile?.role !== 'checkit_admin') return null;
  return <dialog ref={dialog} className={styles.removalDialog} aria-labelledby="organization-lifecycle-title" aria-describedby="organization-lifecycle-description"
    onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close();
    }}>
    <form onSubmit={submit} aria-busy={checking || saving}>
      <div className={styles.dialogHeader}>
        <h2 id="organization-lifecycle-title">{action} organization?</h2>
        <button type="button" className={styles.closeDialog} aria-label="Close organization confirmation" onClick={close} disabled={saving}><X size={18} aria-hidden="true" /></button>
      </div>
      <p className={styles.dialogOrganization}>{review?.confirmation_name || organization.full_name || organization.institute_id}</p>
      <p className={styles.secondary}>{organization.institute_id}</p>
      <p id="organization-lifecycle-description" className={styles.removalDescription}>{archive ? 'Members will lose access. Data and member permissions will be retained.' : 'Members will regain access with their current permissions.'}</p>
      {checking && <p role="status" className={styles.formHint}>Checking organization…</p>}
      {review && archive !== Boolean(review.archived_at) && !stale && <label className={styles.formField} htmlFor="organization-lifecycle-name">
        <span>Type <strong>{review.confirmation_name}</strong> to confirm.</span>
        <input id="organization-lifecycle-name" name="organization-lifecycle-confirmation" aria-label="Organization name confirmation" autoComplete="off" spellCheck={false} autoFocus
          value={confirmation} onChange={event => setConfirmation(event.target.value)} disabled={saving} />
      </label>}
      {error && <p className={styles.formError} role="alert">{error}</p>}
      {!checking && (!review || stale) && <button type="button" className={styles.checkAgain} onClick={() => setAttempt(value => value + 1)} disabled={saving}>Check again</button>}
      <div className={styles.formActions}>
        <button type="button" className={styles.cancelButton} onClick={close} disabled={saving}>Cancel</button>
        <button type="submit" className={styles.createButton} disabled={!canSubmit || saving}>{saving ? (archive ? 'Archiving…' : 'Restoring…') : action}</button>
      </div>
    </form>
  </dialog>;
}
