import React, { useEffect, useRef, useState } from 'react';
import { X, Plus, Search } from 'lucide-react';
import supabase from '../../helper/SupabaseClients';
import { usePortalProfile } from '../../../lib/portalProfile.js';
import { fetchOrganizationDetails, saveOrganizationDetails } from '../../../lib/systemAdminOperations.js';
import InviteOrganizationMembersDialog from '../team/InviteOrganizationMembersDialog.jsx';
import { fetchOrganizationInvitations, resendOrganizationInvitation } from '../team/OrganizationInvitations.js';
import RevokeOrganizationInvitationDialog from '../team/RevokeOrganizationInvitationDialog.jsx';
import MemberStatusDialog from '../team/MemberStatusDialog.jsx';
import OrganizationCommercialFields from './OrganizationCommercialFields.jsx';
import styles from './InstitutesPage.module.css';

const MEMBERS_PER_PAGE = 5;

export default function OrganizationDetailsPanel({ organization, onClose }) {
  const profile = usePortalProfile();
  const dialog = useRef(null); const pending = useRef(false); const active = useRef(false);
  const [memberSearch, setMemberSearch] = useState('');
  const [memberPages, setMemberPages] = useState({});
  const [commercial, setCommercial] = useState({});
  const [data, setData] = useState(null); const [contacts, setContacts] = useState([]);
  const [loading, setLoading] = useState(true); const [saving, setSaving] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const [invitations, setInvitations] = useState(null); const [invitationError, setInvitationError] = useState('');
  const [resending, setResending] = useState(null); const [revoking, setRevoking] = useState(null);
  const [attempt, setAttempt] = useState(0); const [stale, setStale] = useState(false); const [member, setMember] = useState(null); const [inviteOpen, setInviteOpen] = useState(false);
  useEffect(() => {
    if (profile?.role !== 'checkit_admin') return;
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
    let current = true; active.current = true; setLoading(true); setError(''); setData(null); setStale(false);
    setInvitations(null); setInvitationError(''); setMemberSearch(''); setMemberPages({});
    void Promise.allSettled([fetchOrganizationDetails(supabase, organization.institute_id), fetchOrganizationInvitations(supabase, organization.institute_id)]).then(([details, invites]) => {
      if (!current) return;
      if (details.status === 'fulfilled') { setData(details.value); setCommercial(details.value.commercial || {}); setContacts(details.value.contacts.map(contact => ({ ...contact }))); }
      else setError(details.reason.message || 'Organization details could not load.');
      if (invites.status === 'fulfilled') setInvitations(invites.value);
      else setInvitationError(invites.reason.message || 'Pending invitations could not load.');
      setLoading(false);
    });
    return () => { current = false; active.current = false; };
  }, [organization.institute_id, profile?.id, profile?.role, attempt]);
  const close = () => { if (!pending.current && !member && !inviteOpen && !revoking) onClose(); };
  const save = async event => {
    event.preventDefault(); if (!data || pending.current || stale || inviteOpen || member || revoking) return;
    pending.current = true; setSaving(true); setError(''); setNotice('');
    try { const result = await saveOrganizationDetails(supabase, data, contacts, data.onboarding_status, commercial); if (active.current) { setData(result); setCommercial(result.commercial); setContacts(result.contacts); setNotice('Details saved.'); } }
    catch (failure) { if (active.current) { setError(failure.message); if (failure.code === 'RECORD_CHANGED') setStale(true); } }
    finally { pending.current = false; if (active.current) setSaving(false); }
  };
  const updateContact = (index, key, value) => setContacts(current => current.map((contact, position) => position === index ? { ...contact, [key]: value } : contact));
  const busy = saving || resending !== null;
  const invitationsById = new Map((invitations || []).map(invitation => [invitation.id, invitation]));
  const memberIds = new Set((data?.members || []).map(person => person.id));
  const people = [...(data?.members || []), ...(invitations || []).filter(invitation => !memberIds.has(invitation.id))];
  const memberQuery = memberSearch.trim().toLowerCase();
  const filteredPeople = people.filter(person => {
    const invitation = invitationsById.get(person.id);
    return [person.full_name, invitation?.full_name, person.email, person.role === 'admin' ? 'Admin' : person.role_name || 'Member']
      .some(value => String(value || '').toLowerCase().includes(memberQuery));
  });
  const refreshPeople = async () => {
    const [details, invites] = await Promise.allSettled([fetchOrganizationDetails(supabase, organization.institute_id), fetchOrganizationInvitations(supabase, organization.institute_id)]);
    if (!active.current) return;
    if (details.status === 'fulfilled') setData(current => ({ ...current, members: details.value.members, area_count: details.value.area_count, location_count: details.value.location_count, device_count: details.value.device_count, archived_at: details.value.archived_at }));
    else setError('Members could not reload. Reopen organization details to reload members.');
    if (invites.status === 'fulfilled') { setInvitations(invites.value); setInvitationError(''); }
    else { setInvitations(null); setInvitationError(invites.reason.message || 'Pending invitations could not reload.'); }
  };
  const resend = async invitation => {
    if (pending.current || member || inviteOpen || revoking) return;
    pending.current = true; setResending(invitation.id); setInvitationError(''); setNotice('');
    try { await resendOrganizationInvitation(supabase, organization.institute_id, invitation); await refreshPeople(); if (active.current) setNotice(`Invitation sent to ${invitation.email}.`); }
    catch (failure) { await refreshPeople(); if (active.current) setInvitationError(failure.message || 'The resend could not be confirmed.'); }
    finally { pending.current = false; if (active.current) setResending(null); }
  };
  const renderMembers = (members, title) => {
    const pageCount = Math.max(1, Math.ceil(members.length / MEMBERS_PER_PAGE));
    const page = Math.min(memberPages[title] || 1, pageCount);
    const start = (page - 1) * MEMBERS_PER_PAGE;
    const changePage = next => setMemberPages(current => ({ ...current, [title]: next }));
    return <section className={styles.detailsSection} aria-label={title}>
    <h3>{title}</h3>
    {!members.length ? <p className={styles.secondary}>{memberQuery ? 'No matches.' : 'None assigned.'}</p> : <ul className={styles.memberList}>{members.slice(start, start + MEMBERS_PER_PAGE).map(person => {
      const invitation = invitationsById.get(person.id);
      return <li key={person.id}>
        <div>
          <div className={styles.memberName}>
            <strong>{person.full_name || invitation?.full_name || person.email}</strong>
            {invitation && <span className={styles.invitationBadge}>{invitation.status === 'revoked' ? 'Invite revoked' : 'Pending invitation'}</span>}
          </div>
          <span>{person.email}</span>
          <span>{person.suspended_at ? 'Suspended' : (person.role === 'admin' ? 'Admin' : person.role_name || 'Member')}</span>
        </div>
        {invitation ? <div className={styles.rowActions}>
          <button type="button" className={styles.quietAction} aria-label={`Resend invite to ${invitation.email}`} disabled={busy || Boolean(data.archived_at) || Boolean(person.suspended_at || invitation.suspended_at)} onClick={() => void resend(invitation)}>{resending === invitation.id ? 'Sending…' : 'Resend'}</button>
          <button type="button" className={styles.quietAction} aria-label={`Revoke invite to ${invitation.email}`} disabled={busy || invitation.status === 'revoked'} onClick={() => setRevoking(invitation)}>Revoke</button>
        </div> : <button type="button" className={styles.quietAction} onClick={() => setMember(person)} disabled={busy}>{person.suspended_at ? 'Reactivate' : 'Suspend'}</button>}
      </li>;
    })}</ul>}
    {members.length > 0 && <div className={styles.memberPagination}>
      <span className={styles.secondary} aria-live="polite" aria-atomic="true">{start + 1}–{Math.min(start + MEMBERS_PER_PAGE, members.length)} of {members.length}</span>
      {pageCount > 1 && <nav aria-label={`${title} pages`}>
        <button type="button" className={styles.quietAction} aria-label={`${title}: previous page`} disabled={busy || page === 1} onClick={() => changePage(page - 1)}>Previous</button>
        <span className={styles.secondary}>Page {page} of {pageCount}</span>
        <button type="button" className={styles.quietAction} aria-label={`${title}: next page`} disabled={busy || page === pageCount} onClick={() => changePage(page + 1)}>Next</button>
      </nav>}
    </div>}
  </section>;
  };
  if (profile?.role !== 'checkit_admin') return null;
  return <>
    <dialog ref={dialog} className={`${styles.removalDialog} ${styles.detailsPanel}`} aria-labelledby="organization-details-title"
      onCancel={event => { event.preventDefault(); close(); }} onClick={event => {
        if (event.target !== event.currentTarget) return; const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close();
      }}>
      <div className={styles.dialogHeader}><h2 id="organization-details-title">{data?.full_name || organization.full_name}</h2><button type="button" className={styles.closeDialog} aria-label="Close organization details" onClick={close} disabled={busy || Boolean(member) || inviteOpen || Boolean(revoking)}><X size={18} aria-hidden="true" /></button></div>
      {loading && <p role="status">Loading organization…</p>}
      {error && <p className={styles.formError} role="alert">{error}</p>}
      {notice && <p className={styles.successMessage} role="status">{notice}</p>}
      {!loading && (!data || stale) && <button type="button" className={styles.quietAction} onClick={() => setAttempt(value => value + 1)} disabled={busy}>Reload details</button>}
      {data && <>
        <p className={styles.secondary}>{data.archived_at ? 'Archived organization' : 'Active organization'}</p>
        <dl className={styles.detailMetrics}>{[['Areas', data.area_count], [data.location_label || 'Locations', data.location_count], ['Devices', data.device_count]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value == null ? '—' : Number(value).toLocaleString()}</dd></div>)}</dl>
        <form onSubmit={save} aria-busy={busy}>
          <section className={styles.detailsSection}><div className={styles.sectionHeading}><h3>Customer contacts</h3><button type="button" className={styles.quietAction} onClick={() => setContacts(current => [...current, { name: '', email: '', phone: '', title: '' }])} disabled={busy || contacts.length >= 20}><Plus size={14} aria-hidden="true" /> Add contact</button></div>
            {!contacts.length && <p className={styles.secondary}>No customer contacts added.</p>}
            {contacts.map((contact, index) => <fieldset className={styles.contactFields} key={index} disabled={busy}><legend>Contact {index + 1}</legend><div className={styles.contactGrid}>{[['name', 'Name', 150], ['title', 'Title', 100], ['email', 'Email', 254], ['phone', 'Phone', 40]].map(([key, label, limit]) => <label key={key} className={styles.formField}>{label}<input type={key === 'email' ? 'email' : key === 'phone' ? 'tel' : 'text'} aria-label={`Contact ${index + 1} ${label.toLowerCase()}`} value={contact[key] || ''} onChange={event => updateContact(index, key, event.target.value)} maxLength={limit} required={key === 'name'} /></label>)}</div><button type="button" className={styles.removeAction} aria-label={`Remove contact ${index + 1}`} onClick={() => setContacts(current => current.filter((_, position) => position !== index))}><X size={16} aria-hidden="true" /></button></fieldset>)}
          </section>
          {!data.commercial && <p className={styles.formError} role="alert">Billing and contract setup is not finished for this platform.</p>}
          <OrganizationCommercialFields value={commercial} onChange={setCommercial} disabled={busy || stale || !data.commercial} />
          <div className={styles.formActions}><button type="submit" className={styles.createButton} disabled={busy || stale || !data.commercial}>{saving ? 'Saving…' : 'Save details'}</button></div>
        </form>
        <div className={`${styles.detailsSection} ${styles.sectionHeading}`}><h3>Members and admins</h3><button type="button" className={styles.createButton} aria-label={`Invite members to ${data.full_name}`} disabled={busy || Boolean(data.archived_at)} title={data.archived_at ? 'Restore this organization before inviting members' : 'Invite members'} onClick={() => setInviteOpen(true)}>Invite</button></div>
        <label className={`${styles.search} ${styles.memberSearch}`}>
          <Search size={16} aria-hidden="true" />
          <input type="search" aria-label="Search organization members" placeholder="Search name, email or role" value={memberSearch} onChange={event => { setMemberSearch(event.target.value); setMemberPages({}); }} />
        </label>
        {invitationError && <p className={styles.formError} role="alert">{invitationError}</p>}
        {renderMembers(filteredPeople.filter(person => person.role === 'admin'), 'Organization admins')}
        {renderMembers(filteredPeople.filter(person => person.role !== 'admin'), 'Members')}
      </>}
    </dialog>
    {inviteOpen && <InviteOrganizationMembersDialog organization={data} onClose={() => setInviteOpen(false)} onInvited={async () => { await refreshPeople(); if (active.current) setNotice('Invitations sent.'); }} />}
    {revoking && <RevokeOrganizationInvitationDialog instituteId={organization.institute_id} invitation={revoking} onClose={() => setRevoking(null)} onInvalidated={() => void refreshPeople()} onRevoked={async () => {
      await refreshPeople(); if (active.current) { setRevoking(null); setNotice('Invitation revoked.'); }
    }} />}
    {member && <MemberStatusDialog member={member} onClose={() => setMember(null)} onChanged={result => {
      setData(current => ({ ...current, members: current.members.map(person => person.id === result.id ? { ...person, suspended_at: result.suspended_at } : person) }));
      setMember(null); setNotice(`${result.confirmation_name} ${result.suspended_at ? 'suspended' : 'reactivated'}.`);
    }} />}
  </>;
}
