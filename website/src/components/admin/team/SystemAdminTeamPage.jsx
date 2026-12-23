import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, UsersRound, X } from 'lucide-react';
import supabase from '../../helper/SupabaseClients';
import ProfileAvatar from '../../Header/ProfileAvatar';
import { usePortalProfile } from '../../../lib/portalProfile.js';
import MemberStatusDialog from './MemberStatusDialog.jsx';
import InviteSystemAdminDialog from './InviteSystemAdminDialog.jsx';
import { fetchSystemAdminMembers, inviteSystemAdmin } from './SystemAdminData.js';
import RemoveSystemAdminDialog from './RemoveSystemAdminDialog.jsx';
import styles from '../pages/InstitutesPage.module.css';

export default function SystemAdminTeamPage() {
  const profile = usePortalProfile();
  const [members, setMembers] = useState([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedMember, setSelectedMember] = useState(null);
  const [statusMember, setStatusMember] = useState(null);
  const [removedName, setRemovedName] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [resending, setResending] = useState(null);
  const resendPending = useRef(false);
  const [actionError, setActionError] = useState('');
  const [inviteNotice, setInviteNotice] = useState('');
  useEffect(() => {
    if (profile?.role !== 'checkit_admin') return;
    let active = true;
    void (async () => {
      setLoading(true); setMembers([]); setError('');
      try {
        const data = await fetchSystemAdminMembers(supabase);
        if (active) setMembers(data);
      } catch {
        if (active) setError('The system admin team could not load.');
      } finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, [profile?.id, profile?.role, refresh]);
  const resend = async member => {
    if (resendPending.current) return;
    resendPending.current = true; setResending(member.id); setActionError(''); setInviteNotice('');
    try { await inviteSystemAdmin(supabase, { email: member.email, resendId: member.id }); setInviteNotice(`Invitation sent to ${member.email}.`); setRefresh(value => value + 1); }
    catch (failure) { setActionError(failure.message || 'The invitation could not be confirmed.'); }
    finally { resendPending.current = false; setResending(null); }
  };
  const visible = useMemo(() => {
    const tokens = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    return members.filter(member => tokens.every(token =>
      `${member.full_name || ''} ${member.email || ''}`.toLowerCase().includes(token)));
  }, [members, query]);
  if (profile?.role !== 'checkit_admin') return null;
  return <main className={styles.page} aria-labelledby="system-team-title" data-page-loading={loading}>
    <header className={styles.header}>
      <h1 id="system-team-title">Team</h1>
      <p className={styles.subtitle}>{loading ? 'System admins' : `${members.length} system ${members.length === 1 ? 'admin' : 'admins'}`}</p>
    </header>
    {actionError && <p className={styles.formError} role="alert">{actionError}</p>}
    {inviteNotice && <p className={styles.successMessage} role="status">{inviteNotice}</p>}
    {removedName && <p className={styles.successMessage} role="status">{removedName} removed.</p>}
    <div className={styles.toolbar}>
      <label className={styles.search}><Search size={17} aria-hidden="true" />
        <input type="search" aria-label="Search system admins" placeholder="Search by name or email" value={query} onChange={event => setQuery(event.target.value)} />
      </label>
      <button type="button" className={styles.createButton} onClick={() => setInviteOpen(true)}>Invite</button>
    </div>
    <section aria-label="System admin team" aria-busy={loading}>
      {loading && <p className={styles.empty} role="status">Loading team…</p>}
      {error && <p className={styles.empty} role="alert">{error}</p>}
      {!loading && !error && <>
        <div className={styles.tableScroll}>
          <table className={`${styles.table} ${styles.teamTable}`}>
            <thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col"><span className={styles.visuallyHidden}>Actions</span></th></tr></thead>
            <tbody>{visible.map(member => <tr key={member.id}>
              <th scope="row"><div className={styles.identity}>
                <ProfileAvatar profile={member} className={styles.avatar} />
                <span className={styles.name}>{member.full_name || member.email || 'System admin'}</span>
              </div></th>
              <td className={styles.email}>{member.email || '—'}</td>
              <td><span className={styles.roleBadge}>System Admin</span></td>
              <td className={styles.secondary}>{member.suspended_at ? 'Suspended' : member.access_status === 'pending_invite' ? (member.invitation_expires_at && Date.parse(member.invitation_expires_at) < Date.now() ? 'Invite expired' : 'Invited') : member.access_status === 'joined' ? 'Joined' : member.access_status === 'awaiting_sign_in' ? 'Awaiting sign in' : '—'}</td>
              <td><div className={styles.rowActions}><button type="button" className={styles.quietAction} disabled={!profile.id || member.id === profile.id || resending !== null} onClick={() => setStatusMember(member)} aria-label={`${member.suspended_at ? 'Reactivate' : 'Suspend'} ${member.full_name || member.email}`}>{member.suspended_at ? 'Reactivate' : 'Suspend'}</button>{!member.suspended_at && member.access_status === 'pending_invite' && <button type="button" className={styles.quietAction} aria-label={`Resend invite to ${member.email}`} disabled={resending !== null || !member.email} onClick={() => void resend(member)}>{resending === member.id ? 'Sending…' : 'Resend'}</button>}<button type="button" className={styles.removeAction} aria-label={`Remove ${member.full_name || member.email || 'system admin'}`}
                title={member.id === profile.id ? 'You cannot remove yourself' : `Remove ${member.full_name || member.email || 'system admin'}`}
                disabled={resending !== null || !profile.id || member.id === profile.id} onClick={() => setSelectedMember(member)}><X size={16} aria-hidden="true" /></button></div></td>
            </tr>)}</tbody>
          </table>
        </div>
        {!visible.length && <div className={styles.empty}>
          <UsersRound size={24} aria-hidden="true" />
          <p>{query.trim() ? 'No system admins match your search.' : 'No system admins are available.'}</p>
        </div>}
      </>}
    </section>
    {inviteOpen && <InviteSystemAdminDialog onClose={() => setInviteOpen(false)} onInvited={() => setRefresh(value => value + 1)} />}
    {statusMember && <MemberStatusDialog member={statusMember} onClose={() => setStatusMember(null)} onChanged={result => {
      setMembers(current => current.map(member => member.id === result.id ? { ...member, suspended_at: result.suspended_at } : member));
      setStatusMember(null); setInviteNotice(`${result.confirmation_name} ${result.suspended_at ? 'suspended' : 'reactivated'}.`);
    }} />}
    {selectedMember && <RemoveSystemAdminDialog key={`${profile.id}:${selectedMember.id}`} member={selectedMember}
      onClose={() => setSelectedMember(null)}
      onRemoved={(id, name) => {
        setMembers(current => current.filter(member => member.id !== id));
        setSelectedMember(null); setRemovedName(name);
      }} />}
  </main>;
}
