import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import supabase from '../../helper/SupabaseClients';
import { usePortalProfile } from '../../../lib/portalProfile.js';
import { createOrganization, organizationSlug } from '../../../lib/organizationCreation.js';
import styles from './InstitutesPage.module.css';

export default function NewOrganizationPage() {
  const profile = usePortalProfile();
  const navigate = useNavigate();
  const location = useLocation();
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const active = useRef(false);
  useEffect(() => {
    active.current = profile?.role === 'checkit_admin';
    return () => { active.current = false; };
  }, [profile?.id, profile?.role]);
  const currentSlug = slugEdited ? slug : organizationSlug(name);
  const returnState = { returnTo: location.state?.returnTo };
  const submit = async event => {
    event.preventDefault();
    if (pending.current || profile?.role !== 'checkit_admin') return;
    pending.current = true;
    setSaving(true); setError('');
    try {
      const created = await createOrganization(supabase, { name, slug: currentSlug });
      if (active.current) navigate('/institutes', { replace: true, state: { ...returnState, createdOrganization: created.full_name } });
    } catch (failure) {
      if (active.current) setError(failure.message || 'The organization could not be created.');
    } finally {
      pending.current = false;
      if (active.current) setSaving(false);
    }
  };
  if (profile?.role !== 'checkit_admin') return null;
  return <main className={styles.page} aria-labelledby="new-organization-title">
    <header className={styles.header}>
      <h1 id="new-organization-title">New organization</h1>
    </header>
    <form className={styles.organizationForm} onSubmit={submit} aria-busy={saving}>
      <fieldset className={styles.formFields} disabled={saving}>
        <label className={styles.formField} htmlFor="organization-name">
          <span>Organization name</span>
          <input id="organization-name" name="organization-name" autoComplete="organization" autoFocus required minLength={2} maxLength={150}
            placeholder="Acme University" value={name} onChange={event => setName(event.target.value)} />
        </label>
        <label className={styles.formField} htmlFor="organization-slug">
          <span>Slug</span>
          <input id="organization-slug" name="organization-slug" autoComplete="off" autoCapitalize="none" spellCheck={false} required minLength={2} maxLength={50}
            pattern="[a-z][a-z0-9]*(-[a-z0-9]+)*" aria-describedby="organization-slug-hint"
            placeholder="acme-university" value={currentSlug} onChange={event => { setSlugEdited(true); setSlug(event.target.value.toLowerCase()); }} />
          <span id="organization-slug-hint" className={styles.formHint}>Used in the organization’s URL. Start with a letter and use lowercase letters, numbers, or hyphens.</span>
        </label>
      </fieldset>
      {error && <p className={styles.formError} role="alert">{error}</p>}
      <div className={styles.formActions}>
        <button type="button" className={styles.cancelButton} disabled={saving} onClick={() => navigate('/institutes', { state: returnState })}>Cancel</button>
        <button type="submit" className={styles.createButton} disabled={saving}>{saving ? 'Creating…' : 'Create organization'}</button>
      </div>
    </form>
  </main>;
}
