import { GroupDropdown, GroupManager, ManagerSelect, UnsavedChangesDialog, SaveConfirmation, ScopeLocationPicker } from './TeamGroups.jsx';
import ProfileAvatar from "../../Header/ProfileAvatar";
import ProfileModal from "../../Header/ProfileModal";
import { PROFILE_UPDATED_EVENT, withProfilePhotos } from "../../Header/ProfilePhoto.js";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Camera, Check, ChevronDown, ChevronRight, Copy, Mail, MapPin, Plus, Search, Send, ShieldCheck, Trash2, UserPlus, Users, X } from "lucide-react";
import supabase from "../../helper/SupabaseClients";
import { fetchInstitutionTeamMembers, inviteTeamMember, removeTeamMember, updateTeamMemberRole, fetchTeamWorkspace, updateTeamMemberAccess, saveTeamRole, deleteTeamRole, saveTeamGroup, archiveTeamGroup, updateTeamMemberGroups } from "./TeamData";
import styles from "./TeamPage.module.css";
import { canInviteUsers, definitionDraftKey, permissionCapabilities, hasRolePermission, toggleRolePermission, TEAM_ROLES, parseInviteEmails, parseTeamGroups, sendInviteBatch, TEAM_PERMISSIONS, customRoleForMember, teamRoleChoices, invitationRole, validateRoleDefinition, teamInviteRoleChoices, canAssignCustomRole, canManageMemberGroups, memberLocationScope } from "./TeamManagement.js";

const matchesSearch = (member, query) => {
  if (!query) return true;

  const haystack = [
    member.full_name,
    member.email
  ].filter(Boolean).join(" ").toLowerCase();

  return haystack.includes(query);
};

const getMemberSortLabel = (member) =>
  String(member.full_name || member.email || "").trim().toLowerCase();

const sortMembersAlphabetically = (members) =>
  [...members].sort((firstMember, secondMember) =>
    getMemberSortLabel(firstMember).localeCompare(getMemberSortLabel(secondMember), undefined, {
      sensitivity: "base"
    })
  );

const MEMBER_TONES = ["forest", "ocean", "indigo", "plum", "amber", "teal"];

const getMemberTone = (member) => {
  const identity = String(member.email || member.id || member.full_name || "member").trim().toLowerCase();
  const hash = Array.from(identity).reduce((value, character) => (
    (Math.imul(value, 31) + character.codePointAt(0)) >>> 0
  ), 0);
  return MEMBER_TONES[hash % MEMBER_TONES.length];
};

const normalizeRole = (role) => {
  const normalized = String(role || "viewer").trim().toLowerCase();
  return normalized === "user" ? "viewer" : normalized;
};

const MEMBER_ROLES = TEAM_ROLES;

const getRoleLabel = (role) =>
  MEMBER_ROLES.find((option) => option.value === normalizeRole(role))?.label || "Unknown role";

const canManageMember = (currentUserRole, currentUserId, member) =>
  normalizeRole(currentUserRole) === 'checkit_admin' && Boolean(member?.id && member.id !== currentUserId);

const memberAccessLabel = member => {
  if (member?.removal_pending) return '';
  if (member?.invitation_pending || member?.access_status === 'pending_invite') return 'Pending invite';
  if (member?.access_status === 'awaiting_sign_in') return 'Awaiting sign-in';
  return '';
};

const canResendInvitation = (currentUserRole, currentUserId, member, workspace) => {
  if (!canInviteUsers(workspace) || !member?.id || member.id === currentUserId || !member.invitation_pending || !member.email || member.removal_pending ||
    !MEMBER_ROLES.some(option => option.value === normalizeRole(member.role))) return false;
  if (normalizeRole(currentUserRole) === 'checkit_admin') return true;
  if (!workspace.institutes.some(institute => institute.id === member.assigned_institute)) return false;
  if (normalizeRole(currentUserRole) === 'admin') {
    if (normalizeRole(member.role) !== 'admin') return false;
  } else {
    const role = customRoleForMember(workspace, member.id);
    if (!['viewer','field_operator'].includes(normalizeRole(member.role)) || !role ||
      !role.permissions.every(permission => workspace.actor_permissions.includes(permission))) return false;
  }
  if (workspace.can_grant_all) return true;
  const grant = workspace.members.find(entry => entry.id === member.id);
  const allowed = new Set(workspace.locations.map(place => `${place.kind}:${place.id}`));
  return grant?.access_mode === 'selected' && Boolean(grant.locations?.length) &&
    grant.locations.every(place => allowed.has(`${place.kind}:${place.id}`));
};

const TeamSkeleton = () => (
  <div className={styles.memberGrid} aria-label="Loading team members">
    {Array.from({ length: 6 }).map((_, index) => (
      <div className={styles.skeletonCard} key={index}>
        <div className={styles.skeletonAvatar} />
        <div className={styles.skeletonLineLarge} />
        <div className={styles.skeletonLineSmall} />
      </div>
    ))}
  </div>
);

const isDialogBackdropEvent = (event) => {
  if (event.target !== event.currentTarget) return false;
  const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
  return event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom;
};

const emptyAccess = (all = true) => ({ access_mode: all ? 'all' : 'selected', locations: [], groupsText: '' });
const placeKey = place => `${place.kind}:${place.id}`;
const memberGrant = (workspace, id) => workspace?.memberById?.get(id) || workspace?.members.find(member => member.id === id);
const grantValue = grant => ({ access_mode: grant?.access_mode || 'all', locations: grant?.locations || [], groupsText: (grant?.groups || []).join(', ') });
function MemberScope({ member, workspace, compact = false }) {
  const scope = memberLocationScope(member, workspace, 'traffic');
  if (compact) return <span className={styles.memberScope} title={[scope.summary, ...scope.locations.map(place => place.label)].join(' · ')}>
    <MapPin size={14} aria-hidden="true" /><span>{scope.summary}{scope.locations.length > 0 && <span className={styles.scopePreview}> · {scope.locations[0].label}{scope.locations.length > 1 ? ` +${scope.locations.length - 1}` : ''}</span>}</span>
  </span>;
  return <section className={styles.scopeSummary} aria-label="Member location access">
    <div className={styles.scopeSummaryHeading}><h4>Location access</h4><span className={styles.scopeCount}>{scope.summary}</span></div>
    {scope.institution && <p className={styles.scopeInstitution}>{scope.institution}</p>}
    {scope.locations.length > 0 && <ul className={styles.scopeList}>{scope.locations.map(place => <li key={place.key}>
      <MapPin size={15} aria-hidden="true" /><span>{place.label}</span><span className={styles.locationKind}>{place.kind}</span>
    </li>)}</ul>}
  </section>;
}

function AccessFields({ value, onChange, options, instituteId, allowAll, disabled, role, groupOptions = [], groupLabel = 'Member groups' }) {
  const available = (options || []).filter(place => place.institute_id === instituteId);
  const global = role === 'checkit_admin';
  const grouped = Boolean(value.groupsText.trim());
  return <div className={styles.accessFields}>
    <label><span>Location access</span>
      <ManagerSelect aria-label="Location access" value={global ? 'all' : value.access_mode} disabled={disabled || global || grouped}
        onChange={event => onChange({ ...value, access_mode: event.target.value, locations: [] })}>
        <option value="all" disabled={!allowAll}>All locations in this institution</option>
        <option value="selected">Selected areas / lanes</option>
      </ManagerSelect>
    </label>
    {global && <p className={styles.fieldHint}>System admins have access across customer locations.</p>}
    {!global && !grouped && value.access_mode === 'selected' && <fieldset className={styles.locationChoices} disabled={disabled}>
      <legend>Choose locations</legend>
      <span className={styles.selectionCount} aria-live="polite">{value.locations.length} selected</span>
      <ScopeLocationPicker key={instituteId} available={available} value={value} onChange={onChange} disabled={disabled} platform='traffic' />
      {!available.length && <p className={styles.fieldHint}>No assignable locations are available.</p>}
    </fieldset>}
    {!global && value.access_mode === 'selected' && <p className={styles.fieldHint}>Reports stay within the member’s permitted locations.</p>}
    {!global && <><GroupDropdown options={groupOptions} value={value} onChange={onChange} disabled={disabled} label={groupLabel} />
      {grouped && <p className={styles.fieldHint}>{value.groupsText.includes(',') ? 'Access comes from the combined locations of the selected groups.' : 'Access comes from the selected group’s locations.'}</p>}</>}

  </div>;
}

function TeamControlsStatus({ workspace, error, onRetry }) {
  if (workspace) return null;
  if (!error) return <p className={styles.controlsStatus} role="status">Loading team controls…</p>;
  return <div className={styles.controlsStatus} role="alert"><p>{error}</p>
    <button type="button" className={styles.retryControls} onClick={onRetry}>Retry</button>
  </div>;
}

const TeamPage = () => {
  const [members, setMembers] = useState([]);
  const [institutionId, setInstitutionId] = useState(null);
  const [currentUserId, setCurrentUserId] = useState("");
  const [currentUserRole, setCurrentUserRole] = useState("viewer");
  const [currentUserInstitute, setCurrentUserInstitute] = useState('');
  const [searchTerm, setSearchTerm] = useState("");
  const [copiedEmail, setCopiedEmail] = useState("");
  const [activeMember, setActiveMember] = useState(null);
  const [roleDraft, setRoleDraft] = useState("");
  const [memberFeedback, setMemberFeedback] = useState(null);
  const [savingMember, setSavingMember] = useState(false);
  const memberSaveRequestRef = useRef(null);
  const [profileEditorOpen, setProfileEditorOpen] = useState(false);
  const memberDialogRef = useRef(null);
  const resendRequestRef = useRef(null);
  const [resendingMemberId, setResendingMemberId] = useState("");
  const [resendFeedback, setResendFeedback] = useState(null);
  const backdropPointerRef = useRef(null);
  const [selectedMember, setSelectedMember] = useState(null);
  const removalDialogRef = useRef(null);
  const [confirmationName, setConfirmationName] = useState("");
  const [actionError, setActionError] = useState("");
  const [removalMessage, setRemovalMessage] = useState(null);
  const [isRemovalMessageClosing, setIsRemovalMessageClosing] = useState(false);
  const [savingAction, setSavingAction] = useState("");
  const [inviteOpen, setInviteOpen] = useState(false);
  const inviteDialogRef = useRef(null);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("");
  const [inviteLoading, setInviteLoading] = useState(false);
  const [inviteError, setInviteError] = useState("");
  const [inviteMessage, setInviteMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const teamRequest = useRef(0);
  const [teamAttempt, setTeamAttempt] = useState(0);
  const [workspaceData, setWorkspace] = useState(null);
  const workspace = useMemo(() => workspaceData ? { ...workspaceData,
    memberById: new Map(workspaceData.members.map(member => [member.id, member])),
    roleById: new Map(workspaceData.custom_roles.map(role => [role.id, role])),
    assignmentById: new Map(workspaceData.role_assignments.map(member => [member.id, member])),
    locationByKey: new Map(workspaceData.locations.map(place => [`${place.institute_id}:${placeKey(place)}`, place])),
  } : null, [workspaceData]);
  const [workspaceError, setWorkspaceError] = useState('');
  const [workspaceAttempt, setWorkspaceAttempt] = useState(0);
  const [groupFilter, setGroupFilter] = useState('');
  const [inviteResults, setInviteResults] = useState([]);
  const [inviteInstitution, setInviteInstitution] = useState('');
  const [inviteAccess, setInviteAccess] = useState(emptyAccess());
  const [accessDraft, setAccessDraft] = useState(emptyAccess());
  const inviteRequest = useRef(false);
  const [groupsOpen, setGroupsOpen] = useState(false);
  const [roleDeletePending, setRoleDeletePending] = useState(false);
  const [replacementRole, setReplacementRole] = useState('');
  const [rolesOpen, setRolesOpen] = useState(false);
  const rolesDialogRef = useRef(null);
  const [roleManagerInstitution, setRoleManagerInstitution] = useState('');
  const [roleEditorId, setRoleEditorId] = useState('');
  const [roleCreating, setRoleCreating] = useState(false);
  const [customRoleName, setCustomRoleName] = useState('');
  const [customRolePermissions, setCustomRolePermissions] = useState(['analytics.read']);
  const [customRoleFeedback, setCustomRoleFeedback] = useState(null);
  const [customRoleSaving, setCustomRoleSaving] = useState(false);
  const customRoleRequest = useRef(false);
  const roleBaseline = useRef(definitionDraftKey({permissions:['analytics.read']}));
  const [roleExitRequested, setRoleExitRequested] = useState(false);
  useEffect(() => {
    if (rolesOpen && rolesDialogRef.current && !rolesDialogRef.current.open) rolesDialogRef.current.showModal();
  }, [rolesOpen]);


  useEffect(() => {
    let active = true;
    setWorkspace(null); setWorkspaceError('');
    if (!currentUserId) return;
    fetchTeamWorkspace(supabase).then(data => {
      if (active) { setWorkspace(data); setInviteAccess(emptyAccess(data.can_grant_all)); }
    }).catch(error => { if (active) setWorkspaceError(error.message || 'Team controls could not load.'); });
    return () => { active = false; };
  }, [currentUserId, currentUserRole, workspaceAttempt, institutionId]);

  // Refresh the catalog on return to Teams without replacing an open draft.
  useEffect(() => {
    if (!currentUserId || rolesOpen || groupsOpen || inviteOpen || activeMember) return;
    let active=true;
    const refresh=()=>{
      if (document.visibilityState === 'hidden') return;
      fetchTeamWorkspace(supabase).then(data=>{if(active){setWorkspace(data);setWorkspaceError('');}})
        .catch(error=>{if(active)setWorkspaceError(error.message || 'Team controls could not load.');});
    };
    window.addEventListener('focus',refresh);
    return ()=>{active=false;window.removeEventListener('focus',refresh);};
  },[currentUserId,rolesOpen,groupsOpen,inviteOpen,activeMember]);

  const activeMemberGrant = memberGrant(workspace, activeMember?.id);
  useEffect(() => {
    setAccessDraft(grantValue(activeMemberGrant));
  }, [activeMember?.id, activeMemberGrant]);


  useEffect(() => {
    let isMounted = true;

    let inFlight = false;
    const loadTeam = async (background = false) => {
      if (inFlight) return;
      inFlight = true;
      const request = ++teamRequest.current;
      if (!background) { setLoading(true); setError(""); }

      try {
        const result = await fetchInstitutionTeamMembers(supabase);
        if (!isMounted || request !== teamRequest.current) return;
        setMembers(result.members);
        setActiveMember(current => current ? result.members.find(member => member.id === current.id) || null : null);
        setInstitutionId(result.institutionId);
        setCurrentUserId(result.currentUserId || "");
        setCurrentUserRole(result.currentUserRole || "viewer");
        setCurrentUserInstitute(result.currentUserInstitute || '');
      } catch (err) {
        if (!isMounted || request !== teamRequest.current || background) return;
        setError(err.code === '57014' ? "Team members took too long to load. Try again." : err.message || "Team members could not be loaded.");
      } finally {
        inFlight = false;
        if (isMounted && request === teamRequest.current) setLoading(false);
      }
    };

    loadTeam();
    const refresh = () => { if (document.visibilityState !== "hidden") void loadTeam(true); };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    const timer = window.setInterval(refresh, 30000);
    return () => {
      isMounted = false;
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      window.clearInterval(timer);
    };
  }, [teamAttempt]);

  useEffect(() => {
    if (!removalMessage) return undefined;
    const timer = window.setTimeout(() => setIsRemovalMessageClosing(true), 3000);
    return () => window.clearTimeout(timer);
  }, [removalMessage]);

  useEffect(() => {
    if (!removalMessage || !isRemovalMessageClosing) return undefined;
    const timer = window.setTimeout(() => {
      setRemovalMessage(null);
      setIsRemovalMessageClosing(false);
    }, 240);
    return () => window.clearTimeout(timer);
  }, [removalMessage, isRemovalMessageClosing]);

  useEffect(() => {
    const updated = ({ detail }) => {
      if (!detail?.id) return;
      const photo = { avatar_path: detail.avatar_path, avatar_url: detail.avatar_url || '' };
      setMembers(current => current.map(member => member.id === detail.id ? { ...member, ...photo } : member));
      setActiveMember(current => current?.id === detail.id ? { ...current, ...photo } : current);
    };
    window.addEventListener(PROFILE_UPDATED_EVENT, updated);
    return () => window.removeEventListener(PROFILE_UPDATED_EVENT, updated);
  }, []);

  useEffect(() => {
    let active = true;
    const timer = window.setInterval(async () => {
      const refreshed = await withProfilePhotos(supabase, members, { viewerId: currentUserId });
      if (!active) return;
      setMembers(refreshed);
      setActiveMember(current => current ? refreshed.find(member => member.id === current.id) || current : null);
    }, 45 * 60 * 1000);
    return () => { active = false; window.clearInterval(timer); };
  }, [members, currentUserId]);

  useEffect(() => {
    const dialog = removalDialogRef.current;
    if (selectedMember && dialog && !dialog.open) {
      dialog.showModal();
      dialog.querySelector("input")?.focus();
    }
  }, [selectedMember]);

  useEffect(() => {
    const dialog = memberDialogRef.current;
    if (activeMember && dialog && !dialog.open) dialog.showModal();
  }, [activeMember]);

  useEffect(() => {
    const dialog = inviteDialogRef.current;
    if (inviteOpen && dialog && !dialog.open) {
      dialog.showModal();
      dialog.querySelector('#team-invite-emails')?.focus();
    }
  }, [inviteOpen]);

  const getDialogBackdropProps = (closeDialog) => ({
    onPointerDown: (event) => {
      backdropPointerRef.current = isDialogBackdropEvent(event) ? event.currentTarget : null;
    },
    onClick: (event) => {
      const startedOutside = backdropPointerRef.current === event.currentTarget;
      backdropPointerRef.current = null;
      if (startedOutside && isDialogBackdropEvent(event)) closeDialog();
    },
  });

  const closeMemberDetails = () => {
    if (memberSaveRequestRef.current) return;
    memberDialogRef.current?.close();
    setActiveMember(null);
    setResendFeedback(null);
    setRoleDraft("");
    setMemberFeedback(null);
  };

  const normalizedSearch = searchTerm.trim().toLowerCase();
  const matchingMembers = useMemo(
    () => sortMembersAlphabetically(members.filter(member => normalizeRole(member.role) !== 'checkit_admin' && matchesSearch(member, normalizedSearch))),
    [members, normalizedSearch]
  );
  const groupOptions = useMemo(
    () => [...new Set(matchingMembers.flatMap(member => memberGrant(workspace, member.id)?.groups || []))]
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })),
    [matchingMembers, workspace]
  );
  // A removed member, changed assignment or search can remove the chosen group.
  if (groupFilter && !groupOptions.includes(groupFilter)) setGroupFilter('');
  const filteredMembers = useMemo(
    () => matchingMembers.filter(member => !groupFilter || memberGrant(workspace, member.id)?.groups?.includes(groupFilter)),
    [matchingMembers, groupFilter, workspace]
  );

  const memberSections = useMemo(() => {
    if (!workspace) return [{ key: 'all', label: 'All members', members: filteredMembers }];
    const sections = new Map();
    for (const member of filteredMembers) {
      const groups = memberGrant(workspace, member.id)?.groups || [];
      for (const group of groups.length ? groups : [null]) {
        if (groupFilter && group !== groupFilter) continue;
        if (!sections.has(group)) sections.set(group, []);
        sections.get(group).push(member);
      }
    }
    return [...sections].sort(([a], [b]) => a === null ? 1 : b === null ? -1 : a.localeCompare(b, undefined, { sensitivity: 'base' }))
      .map(([group, members]) => ({ key: group === null ? 'ungrouped' : `group:${group}`, label: group ?? 'Members', members }));
  }, [filteredMembers, workspace, groupFilter]);

  const memberCountLabel = `${filteredMembers.length} ${filteredMembers.length === 1 ? "member" : "members"}`;
  const selectedMemberName = String(selectedMember?.full_name || selectedMember?.email || "this member").trim();
  const canEditSelectedMember = canManageMember(currentUserRole, currentUserId, selectedMember, workspace);
  const removalNameMatches = confirmationName.trim() === selectedMemberName;
  const canInviteMembers = canInviteUsers(workspace);
  const canEditActiveRole = Boolean(activeMember && !activeMember.removal_pending &&
    canAssignCustomRole(normalizeRole(currentUserRole), currentUserId, activeMember, workspace));
  const canManageMembers = normalizeRole(currentUserRole) === 'checkit_admin';
  const canManageGroups = workspace?.groups_version === 1 && workspace.can_manage_groups === true && workspace.actor_permissions?.includes('team.groups.manage') === true;
  const canEditActiveGroups = canManageGroups && canManageMemberGroups(normalizeRole(currentUserRole),currentUserId,activeMember,workspace);
  const canManageRoles = workspace?.actor_permissions?.includes('team.roles.manage') === true;
  const grantableRolePermissions = TEAM_PERMISSIONS.filter(permission => permissionCapabilities(permission).every(value => workspace?.grantable_permissions?.includes(value)));
  const allRolePermissionsSelected = grantableRolePermissions.length > 0 && grantableRolePermissions.every(permission => hasRolePermission(customRolePermissions, permission));
  const someRolePermissionsSelected = grantableRolePermissions.some(permission => permissionCapabilities(permission).some(value => customRolePermissions.includes(value)));
  const assignedInstitute = currentUserInstitute || members.find(member => member.id === currentUserId)?.assigned_institute || (institutionId !== 'all' ? institutionId : '');
  const selectedInstitute = canManageMembers ? (inviteInstitution || assignedInstitute) : assignedInstitute;
  const groupsForInstitute = id => (workspace?.group_catalog || []).filter(group => group.institute_id === id);
  const inviteGroupOptions = groupsForInstitute(selectedInstitute);
  const inviteRoles = teamInviteRoleChoices(currentUserRole, workspace, selectedInstitute);
  const inviteRoleValue = inviteRole || inviteRoles[0]?.value || '';
  const memberRoleChoices = teamRoleChoices(workspace, activeMember?.assigned_institute, currentUserRole);
  const assignedRole = activeMember && !['admin', 'checkit_admin'].includes(activeMember.role) ? customRoleForMember(workspace, activeMember.id) : null;
  const currentMemberRole = assignedRole ? `custom:${assignedRole.id}` : normalizeRole(activeMember?.role);
  const selectedRole = roleDraft || currentMemberRole;
  const roleManagerInstitute = roleManagerInstitution || selectedInstitute || workspace?.institutes[0]?.id || '';
  const roleLabel = member => (!['admin', 'checkit_admin'].includes(member.role) && customRoleForMember(workspace, member.id)?.name) || getRoleLabel(member.role);
  const accessChanged = JSON.stringify(accessDraft) !== JSON.stringify(grantValue(memberGrant(workspace, activeMember?.id)));
  const canEditActiveAccess = canManageMembers && canEditActiveRole && Boolean(activeMember?.assigned_institute);
  const saveMemberDetails = async event => {
    event.preventDefault();
    const roleChanged = selectedRole !== currentMemberRole;
    const saveAccess = (canEditActiveAccess || canEditActiveGroups) && accessChanged;
    if (memberSaveRequestRef.current || resendRequestRef.current || !(canEditActiveRole || canEditActiveGroups) || !workspace || (!roleChanged && !saveAccess)) return;
    if (roleChanged && (!canEditActiveRole || !memberRoleChoices.some(option => option.value === selectedRole))) return;
    let access;
    try {
      if (saveAccess) {
        const global = selectedRole === 'checkit_admin';
        access = { access_mode: global ? 'all' : accessDraft.access_mode,
          locations: global || accessDraft.access_mode === 'all' ? [] : accessDraft.locations,
          groups: global ? [] : parseTeamGroups(accessDraft.groupsText, { allowMultiple: accessDraft.groupsText === grantValue(activeMemberGrant).groupsText }) };
        if (access.access_mode === 'selected' && !access.locations.length && !accessDraft.groupsText && !activeMemberGrant?.groups?.length) throw new Error('Choose at least one location.');
      }
    } catch (error) { setMemberFeedback({ error: error.message }); return; }
    const memberId = activeMember.id;
    memberSaveRequestRef.current = memberId;
    setSavingMember(true);
    setMemberFeedback(null);
    let roleSaved = false;
    ++teamRequest.current;
    try {
      if (roleChanged) {
        const saved = await updateTeamMemberRole(supabase, memberId, selectedRole);
        // Discard directory reads started before the confirmed role change.
        ++teamRequest.current;
        setMembers(current => current.map(member => member.id === memberId ? { ...member, role: saved.role } : member));
        setActiveMember(current => current?.id === memberId ? { ...current, role: saved.role } : current);
        setWorkspace(current => current ? { ...current, role_assignments: [
          ...current.role_assignments.filter(entry => entry.id !== memberId),
          ...(saved.custom_role_id ? [{ id: memberId, custom_role_id: saved.custom_role_id }] : [])
        ] } : current);
        setRoleDraft('');
        roleSaved = true;
      }
      if (saveAccess) {
        const saved = canEditActiveAccess ? await updateTeamMemberAccess(supabase, memberId, access) : await updateTeamMemberGroups(supabase, memberId, access.groups);
        setWorkspace(current => current ? { ...current, members: [...current.members.filter(member => member.id !== memberId), saved] } : current);
      }
      setMemberFeedback({ message: 'Changes saved' });
    } catch (error) {
      const message = error.message || 'Changes could not be saved.';
      setMemberFeedback({ error: roleSaved ? `Role saved. Access and groups could not be saved. ${message}` : message });
    } finally {
      memberSaveRequestRef.current = null;
      setSavingMember(false);
    }
  };

  const openRoleEditor = (id = '', creating = false) => {
    setRoleCreating(creating);
    const role = workspace?.custom_roles?.find(entry => entry.id === id);
    setRoleDeletePending(false); setReplacementRole('');
    roleBaseline.current=definitionDraftKey(role || {permissions:['analytics.read']});setRoleExitRequested(false);
    setRoleEditorId(id); setCustomRoleName(role?.name || '');
    setCustomRolePermissions(role?.permissions || ['analytics.read']); setCustomRoleFeedback(null);
  };
  const roleDirty = Boolean(roleEditorId || roleCreating) && definitionDraftKey({name:customRoleName,permissions:customRolePermissions}) !== roleBaseline.current;
  const closeRoleManager = () => {
    if (customRoleRequest.current || roleExitRequested) return;
    if (roleDirty) setRoleExitRequested(true); else setRolesOpen(false);
  };
  const saveCustomRole = async event => {
    event.preventDefault();
    if (customRoleRequest.current || !workspace || !canManageRoles || (!roleEditorId && !roleCreating)) return false;
    const existing = workspace.custom_roles.find(role => role.id === roleEditorId);
    if (!roleCreating && (!existing || !workspace.editable_role_ids.includes(existing.id))) {
      setCustomRoleFeedback({ error:'Choose a role you can edit, or use Add role.' }); return false;
    }
    let definition;
    try { definition = validateRoleDefinition(customRoleName, customRolePermissions); }
    catch (error) { setCustomRoleFeedback({ error: error.message }); return false; }
    customRoleRequest.current = true; setCustomRoleSaving(true); setCustomRoleFeedback(null);
    try {
      const saved = await saveTeamRole(supabase, { ...definition, id: existing?.id, version: existing?.version, institute_id: roleManagerInstitute });
      setWorkspace(current => ({ ...current, custom_roles: [...current.custom_roles.filter(role => role.id !== saved.id), { ...existing, ...saved }], editable_role_ids:[...new Set([...current.editable_role_ids,saved.id])] }));
      roleBaseline.current=definitionDraftKey(saved);setCustomRoleName(saved.name);setCustomRolePermissions(saved.permissions);
      setRoleCreating(false); setRoleEditorId(saved.id); setCustomRoleFeedback({ message: 'Role saved successfully.' }); return true;
    } catch (error) { setCustomRoleFeedback({ error: error.message || 'Role could not be saved.' }); return false; }
    finally { customRoleRequest.current = false; setCustomRoleSaving(false); }
  };
  const deleteCustomRole = async () => {
    if (customRoleRequest.current || !canManageRoles) return;
    const role = workspace?.custom_roles?.find(entry => entry.id === roleEditorId);
    if (!role) return;
    customRoleRequest.current = true; setCustomRoleSaving(true); setCustomRoleFeedback(null);
    try {
      const deleted = await deleteTeamRole(supabase, role, replacementRole);
      setWorkspace(current => ({ ...current, custom_roles: current.custom_roles.filter(entry => entry.id !== role.id), role_assignments: current.role_assignments.map(entry => entry.custom_role_id === role.id && deleted.replacement_role_id ? { ...entry, custom_role_id:deleted.replacement_role_id } : entry) }));
      openRoleEditor(); setCustomRoleFeedback({ message: 'Role deleted' });
    } catch (error) { setCustomRoleFeedback({ error: error.message || 'Role could not be deleted.' }); }
    finally { customRoleRequest.current = false; setCustomRoleSaving(false); }
  };

  const refreshGroupWorkspace = async () => setWorkspace(await fetchTeamWorkspace(supabase));
  const saveGroup = async group => {
    const saved = await saveTeamGroup(supabase, group);
    setWorkspace(current => ({ ...current, group_catalog:[...(current.group_catalog || []).filter(entry => entry.id !== saved.id),saved] }));
    try { await refreshGroupWorkspace(); return saved; }
    catch { return { ...saved, refreshWarning:'Group saved. Reload Teams to refresh member access.' }; }
  };
  const deleteGroup = async group => {
    await archiveTeamGroup(supabase, group);
    setWorkspace(current => ({ ...current, group_catalog:current.group_catalog.filter(entry => entry.id !== group.id) }));
  };

  const copyEmail = async (email) => {
    if (!email) return;
    try {
      await navigator.clipboard.writeText(email);
      setCopiedEmail(email);
      window.setTimeout(() => setCopiedEmail((current) => (current === email ? "" : current)), 1400);
    } catch {
      setCopiedEmail("");
    }
  };

  const openRemoveConfirmation = (member) => {
    if (memberSaveRequestRef.current) return;
    if (!canManageMember(currentUserRole, currentUserId, member, workspace)) return;
    // Keep the originating profile mounted beneath the removal confirmation.
    setRemovalMessage("");
    setSelectedMember(member);
    setConfirmationName("");
    setActionError("");
    setSavingAction("");
  };

  const closeRemoveConfirmation = () => {
    if (savingAction) return;
    removalDialogRef.current?.close();
    if (!activeMember && selectedMember) {
      setRoleDraft('');setMemberFeedback(null);setResendFeedback(null);
      setActiveMember(members.find(member=>member.id===selectedMember.id) || null);
    }
    setSelectedMember(null);
    setConfirmationName("");
    setActionError("");
  };

  const openInviteModal = () => {
    setInviteEmail("");
    setInviteError("");
    setInviteOpen(true);
    setInviteMessage("");
    setInviteRole("");
  };

  const closeInviteModal = () => {
    if (inviteLoading) return;
    inviteDialogRef.current?.close();
    setInviteOpen(false);
    setInviteEmail("");
    setInviteError("");
    setInviteMessage("");
    setInviteRole("");
  };

  const refreshMembers = async () => {
    const request = ++teamRequest.current;
    const result = await fetchInstitutionTeamMembers(supabase);
    if (request !== teamRequest.current) return;
    setMembers(result.members);
    setInstitutionId(result.institutionId);
    setCurrentUserId(result.currentUserId || "");
    setCurrentUserRole(result.currentUserRole || "viewer");
        setCurrentUserInstitute(result.currentUserInstitute || '');
    setActiveMember(current => current ? result.members.find(member => member.id === current.id) || null : null);
  };

  const resendInvite = async (member) => {
    if (memberSaveRequestRef.current || resendRequestRef.current || !canResendInvitation(currentUserRole, currentUserId, member, workspace)) return;
    resendRequestRef.current = member.id;
    setResendingMemberId(member.id);
    setResendFeedback(null);
    try {
      await inviteTeamMember(supabase, { email: member.email, role: normalizeRole(member.role) });
      setResendFeedback({ memberId: member.id, message: "Invited" });
      try {
        await refreshMembers();
      } catch (refreshError) {
        console.warn("Team list refresh failed after invitation:", refreshError);
      }
    } catch (err) {
      setResendFeedback({ memberId: member.id, error: err.message || "Invite could not be sent." });
    } finally {
      resendRequestRef.current = null;
      setResendingMemberId("");
    }
  };

  const removeMember = async (event) => {
    event.preventDefault();
    if (savingAction || !selectedMember?.id || !canEditSelectedMember) return;
    if (!removalNameMatches) {
      setActionError("Type the member name exactly before removing them.");
      return;
    }

    setSavingAction("remove");
    setActionError("");

    try {
      await removeTeamMember(supabase, selectedMember.id);
      setMembers((current) => current.filter((member) => member.id !== selectedMember.id));
      if (activeMember?.id === selectedMember.id) closeMemberDetails();
      setIsRemovalMessageClosing(false);
      setRemovalMessage({ text: `${selectedMemberName} was removed.` });
      removalDialogRef.current?.close();
      setSelectedMember(null);
      setConfirmationName("");
    } catch (err) {
      setActionError(err.message || "Member could not be removed.");
    } finally {
      setSavingAction("");
    }
  };

  const sendInvite = async (event) => {
    event.preventDefault();
    if (!canInviteMembers || inviteRequest.current || !workspace) return;
    if (!inviteRoles.some(option => option.value === inviteRoleValue)) { setInviteError('Choose a role you can assign.'); return; }
    let emails, groups;
    try {
      emails = parseInviteEmails(inviteEmail); groups = canManageMembers ? parseTeamGroups(inviteAccess.groupsText) : [];
      if (!selectedInstitute) throw new Error('Choose an institution.');
      if (canManageMembers && inviteRoleValue !== 'checkit_admin' && !inviteAccess.groupsText && inviteAccess.access_mode === 'selected' && !inviteAccess.locations.length) throw new Error('Choose at least one location.');
    } catch (error) { setInviteError(error.message); return; }
    inviteRequest.current = true;
    setInviteLoading(true); setInviteError(''); setInviteMessage(''); setInviteResults([]);
    try {
      const options = canManageMembers ? { ...invitationRole(inviteRoleValue), assigned_institute: selectedInstitute,
        access_mode: inviteRoleValue === 'checkit_admin' ? 'all' : inviteAccess.access_mode,
        locations: inviteRoleValue === 'checkit_admin' || inviteAccess.access_mode === 'all' ? [] : inviteAccess.locations, groups } : { ...invitationRole(inviteRoleValue), assigned_institute: selectedInstitute };
      const results = await sendInviteBatch(invitation => inviteTeamMember(supabase, invitation), emails, options);
      const multiple = emails.length > 1;
      setInviteResults(multiple ? results : []);
      const failed = results.filter(result => !result.sent);
      const sent = results.length - failed.length;
      if (sent) setInviteMessage(multiple ? `${sent} invited` : 'Invited');
      if (!multiple && !failed.length) setInviteRole('');
      if (failed.length && !multiple) setInviteError(failed[0].error);
      setInviteEmail(failed.map(result => result.email).join('\n'));
      if (sent) { try { await refreshMembers(); } catch { /* Delivery is already confirmed. */ } }
    } finally { inviteRequest.current = false; setInviteLoading(false); }
  };

  return (
    <main className={styles.teamShell}>
      <section className={styles.teamHeader}>
        <div>
          <h1>Teams</h1>
          <p>Manage your organization’s members.</p>
        </div>
        <div className={styles.headerActions}>
          {canManageGroups && <button className={styles.manageGroupsButton} type="button" onClick={() => setGroupsOpen(true)}><Users size={17} aria-hidden="true" /><span>Manage groups</span></button>}
          {canManageRoles && <button className={styles.manageRolesButton} type="button" disabled={!workspace} onClick={() => { openRoleEditor(); setRolesOpen(true); }}><ShieldCheck size={17} aria-hidden="true" /><span>Manage roles</span></button>}
          {canInviteMembers ? (
            <button className={styles.inviteTrigger} type="button" onClick={openInviteModal} aria-label="Invite members">
              <UserPlus size={16} aria-hidden="true" />
              <span>Invite members</span>
            </button>
          ) : null}
        </div>
      </section>

      <section className={styles.toolbar} aria-label="Team filters">
        <div className={styles.directoryHeading}>
          <Users size={18} aria-hidden="true" />
          <h2>{normalizedSearch ? "Search results" : "All members"}</h2>
          <span className={styles.countPill} aria-live="polite">{memberCountLabel}</span>
        </div>
        <div className={styles.searchField}>
          <Search size={18} aria-hidden="true" />
          <input
            type="search"
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
            placeholder="Search by name or email"
            aria-label="Search members by name or email"
          />
        </div>
        {workspace && <span className={styles.groupFilterControl}>
          <select className={styles.groupFilter} aria-label="Filter by group" value={groupFilter} onChange={event => setGroupFilter(event.target.value)}>
            <option value="">All groups</option>{groupOptions.map(group => <option key={group} value={group}>{group}</option>)}
          </select>
          <ChevronDown size={16} aria-hidden="true" />
        </span>}
      </section>

      {!inviteOpen && !activeMember && <div className={styles.controlsNotice}>
        <TeamControlsStatus workspace={workspace} error={workspaceError} onRetry={() => setWorkspaceAttempt(value => value + 1)} />
      </div>}
      {removalMessage ? (
        <div
          className={`${styles.removalNotice} ${isRemovalMessageClosing ? styles.removalNoticeClosing : ""}`}
          aria-hidden={isRemovalMessageClosing || undefined}
        >
          <div className={styles.removalNoticeContent}>
            <div className={styles.removalSuccess}>
              <p role="status">{removalMessage.text}</p>
              <button type="button" className={styles.dismissMessageButton} aria-label="Dismiss removal message" disabled={isRemovalMessageClosing} onClick={() => setIsRemovalMessageClosing(true)}>
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {loading && <TeamSkeleton />}

      {!loading && error && (
        <section className={styles.stateBox} role="alert">
          <h2>Team could not be loaded</h2>
          <p>{error}</p>
          <button type="button" className={styles.retryControls} onClick={() => setTeamAttempt(value => value + 1)}>Retry</button>
        </section>
      )}

      {!loading && !error && !institutionId && (
        <section className={styles.stateBox}>
          <h2>No institution assigned</h2>
          <p>Your profile is not connected to an institution yet.</p>
        </section>
      )}

      {!loading && !error && institutionId && filteredMembers.length === 0 && (
        <section className={styles.stateBox}>
          <h2>No members found</h2>
          <p>Try a different search or check that profiles are assigned to your institution.</p>
        </section>
      )}

      {!loading && !error && filteredMembers.length > 0 && (
        <section className={styles.memberGroups} aria-label="Team members">
          {memberSections.map(section => <section className={styles.memberGroup} key={section.key} aria-label={section.label}>
            <div className={styles.memberGroupHeading}><h3>{section.label}</h3><span className={styles.countPill}>{section.members.length}</span></div>
            <div className={styles.memberGrid}>
              {section.members.map((member) => (
                <article className={styles.memberCard} key={member.id || member.email} data-member-tone={getMemberTone(member)} data-invitation-pending={Boolean(member.invitation_pending || member.access_status === "pending_invite")}>
                  <button
                    className={styles.memberDetailsButton}
                    type="button"
                    onClick={() => { setResendFeedback(null); setRoleDraft(""); setMemberFeedback(null); setActiveMember(member); }}
                    aria-label={`View details for ${member.full_name || member.email || "member"}`}
                    aria-haspopup="dialog"
                  >
                    <ProfileAvatar className={styles.avatar} tone={getMemberTone(member)} profile={member} />
                    <span className={styles.memberText}>
                      <span className={styles.memberNameRow}>
                        <span className={styles.memberName} title={member.full_name || "Unnamed member"}>{member.full_name || "Unnamed member"}</span>
                        {member.id === currentUserId ? <span className={styles.youBadge}>You</span> : null}
                      </span>
                      <span className={styles.memberBadges}>
                        <span className={styles.roleBadge} data-role={normalizeRole(member.role)} title={roleLabel(member)}>{roleLabel(member)}</span>
                        {memberAccessLabel(member) && <span className={styles.invitationBadge}>{memberAccessLabel(member)}</span>}
                      </span>
                      <span className={styles.memberEmail}>{member.email || "No email available"}</span>
                      <MemberScope member={member} workspace={workspace} compact />
                      <span className={styles.groupBadges}>{memberGrant(workspace, member.id)?.groups?.map(group => <span key={group}>{group}</span>)}</span>
                    </span>
                    <ChevronRight className={styles.memberDetailsArrow} size={16} aria-hidden="true" />
                  </button>
                  {canManageMember(currentUserRole, currentUserId, member, workspace) ? (
                    <button
                      className={styles.removeMemberButton}
                      type="button"
                      onClick={() => openRemoveConfirmation(member)}
                      aria-label={`Remove ${member.full_name || member.email || "member"} from team`}
                      title="Remove"
                    >
                      <X size={18} aria-hidden="true" />
                    </button>
                  ) : null}
                </article>
              ))}
            </div>
          </section>)}
        </section>
      )}

      {groupsOpen && canManageGroups && <GroupManager workspace={workspace} institutionId={selectedInstitute} platform='traffic' onClose={() => setGroupsOpen(false)} onSave={saveGroup} onDelete={deleteGroup} />}

      {rolesOpen && canManageRoles && <dialog ref={rolesDialogRef} className={`${styles.memberModal} ${styles.rolesModal}`} aria-labelledby="team-roles-title"
        onCancel={event => { event.preventDefault(); closeRoleManager(); }}
        {...getDialogBackdropProps(closeRoleManager)}>
        <div className={styles.memberDetailsHeader}>
          <div className={styles.managerHeading}><span className={styles.managerHeadingIcon}><ShieldCheck size={20} aria-hidden="true" /></span><h2 id="team-roles-title">Manage roles</h2></div>
          <button type="button" className={styles.iconButton} aria-label="Close custom roles" disabled={customRoleSaving} onClick={closeRoleManager}><X size={20} aria-hidden="true" /></button>
        </div>
        <form className={styles.customRoleForm} onSubmit={saveCustomRole}>
          {currentUserRole === 'checkit_admin' && <label><span>Institution</span><ManagerSelect aria-label="Role institution" value={roleManagerInstitute} disabled={customRoleSaving}
            onChange={event => { setRoleManagerInstitution(event.target.value); openRoleEditor(); }}>
            {workspace?.institutes.map(institute => <option key={institute.id} value={institute.id}>{institute.name}</option>)}
          </ManagerSelect></label>}
          <div className={styles.definitionChooser}>
            <label><span>Existing roles</span><ManagerSelect aria-label="Custom role to edit" value={roleEditorId} disabled={customRoleSaving} onChange={event => openRoleEditor(event.target.value)}>
              <option value="" disabled>{workspace.custom_roles.some(role => role.institute_id === roleManagerInstitute) ? 'Select a role' : 'No roles yet'}</option>
              {workspace.custom_roles.filter(role => role.institute_id === roleManagerInstitute).sort((a,b) => a.name.localeCompare(b.name)).map(role => <option key={role.id} value={role.id} disabled={workspace.editable_role_ids && !workspace.editable_role_ids.includes(role.id)}>{role.name}</option>)}
            </ManagerSelect></label>
            <button className={styles.definitionAddButton} type="button" disabled={customRoleSaving || !roleManagerInstitute} onClick={() => openRoleEditor('', true)}><Plus size={16} aria-hidden="true" /><span>Add role</span></button>
          </div>
          {customRoleFeedback?.error && <p role="alert">{customRoleFeedback.error}</p>}
          {(roleEditorId || roleCreating) && <section className={styles.definitionEditor}>
          <label><span>Name</span><input className={styles.input} aria-label="Custom role name" value={customRoleName} maxLength={60} required disabled={customRoleSaving} onChange={event => setCustomRoleName(event.target.value)} /></label>
          <fieldset className={styles.rolePermissionChoices} disabled={customRoleSaving}>
            <legend>Permissions</legend>
            <label className={styles.selectAllPermissions}>
              <input type="checkbox" aria-label="Select all permissions" checked={allRolePermissionsSelected}
                ref={input => { if (input) input.indeterminate = someRolePermissionsSelected && !allRolePermissionsSelected; }}
                disabled={!grantableRolePermissions.some(permission => permission.value !== 'analytics.read')}
                onChange={event => {
                  const selected = event.target.checked;
                  setCustomRolePermissions(current => [...new Set(['analytics.read', ...(selected
                    ? [...current, ...grantableRolePermissions.flatMap(permissionCapabilities)]
                    : current.filter(permission => !grantableRolePermissions.some(option => permissionCapabilities(option).includes(permission))))])]);
                }} />
              <span>Select all</span>
            </label>
            {grantableRolePermissions.map(permission => <label key={permission.value}>
              <input type="checkbox" aria-label={permission.label} checked={hasRolePermission(customRolePermissions, permission)} disabled={permission.value === 'analytics.read'}
                ref={input => { if (input) input.indeterminate = !hasRolePermission(customRolePermissions, permission) && permissionCapabilities(permission).some(value => customRolePermissions.includes(value)); }}
                onChange={event => setCustomRolePermissions(current => toggleRolePermission(current, permission, event.target.checked))} />
              <span>{permission.label}</span>
            </label>)}
          </fieldset>
          {roleEditorId && <p className={styles.fieldHint}>Changes apply to everyone assigned this role. Their location access stays the same.</p>}

          {roleDeletePending && <div className={styles.roleDeleteConfirmation}>
            <p>Delete {workspace.custom_roles.find(role => role.id === roleEditorId)?.name}?</p>
            {workspace.role_assignments.some(entry => entry.custom_role_id === roleEditorId) && <label>Replacement role
              <ManagerSelect aria-label="Replacement role" value={replacementRole} onChange={event => setReplacementRole(event.target.value)} disabled={customRoleSaving}>
                <option value="">Choose a replacement role</option>{teamRoleChoices(workspace,roleManagerInstitute,currentUserRole).filter(role => role.value.startsWith('custom:') && role.value !== `custom:${roleEditorId}`).map(role => <option key={role.value} value={role.value.slice(7)}>{role.label}</option>)}
              </ManagerSelect></label>}
          </div>}
          <div className={styles.customRoleActions}>
            {roleEditorId && <button type="button" className={styles.removeFromProfileButton} disabled={customRoleSaving || (roleDeletePending && workspace.role_assignments.some(entry => entry.custom_role_id === roleEditorId) && !replacementRole)} onClick={() => roleDeletePending ? deleteCustomRole() : setRoleDeletePending(true)}>{roleDeletePending ? 'Confirm delete role' : 'Delete role'}</button>}
            {roleDeletePending && <button className={styles.cancelButton} type="button" disabled={customRoleSaving} onClick={() => setRoleDeletePending(false)}>Cancel</button>}
            <button type="submit" className={styles.saveMemberButton} disabled={customRoleSaving || !roleManagerInstitute}>{customRoleSaving ? 'Saving…' : 'Save role'}</button>
          </div>
          </section>}
        </form>
        <SaveConfirmation message={customRoleFeedback?.message} />
        {roleExitRequested && <UnsavedChangesDialog kind="role" saving={customRoleSaving} error={customRoleFeedback?.error}
          onCancel={()=>{if(!customRoleRequest.current)setRoleExitRequested(false);}} onDiscard={()=>{if(!customRoleRequest.current){setRoleExitRequested(false);setRolesOpen(false);}}}
          onSave={async event=>{if(await saveCustomRole(event)){setRoleExitRequested(false);setRolesOpen(false);}}} />}
      </dialog>}

      {activeMember ? (
        <dialog
          ref={memberDialogRef}
          className={`${styles.memberModal} ${styles.memberDetailsDialog}`}
          aria-labelledby="team-member-details-title"
          {...getDialogBackdropProps(closeMemberDetails)}
          onCancel={(event) => {
            event.preventDefault();
            closeMemberDetails();
          }}
        >
          <div className={styles.memberDetailsHeader}>
            <h2 id="team-member-details-title">Member details</h2>
            <button className={styles.iconButton} type="button" onClick={closeMemberDetails} aria-label="Close member details" disabled={savingMember}>
              <X size={20} aria-hidden="true" />
            </button>
          </div>
          <div className={styles.memberDetailsProfile}>
            <ProfileAvatar className={styles.avatar} tone={getMemberTone(activeMember)} profile={activeMember} />
            <div>
              <p className={styles.memberDetailsEyebrow}>Team member</p>
              <h3>{activeMember.full_name || "Unnamed member"}</h3>
              {memberAccessLabel(activeMember) && (
                <p className={styles.memberInvitationStatus}>
                  <span className={styles.invitationBadge}>{memberAccessLabel(activeMember)}</span>
                </p>
              )}
            </div>
          </div>
          <form id="team-member-form" onSubmit={saveMemberDetails} aria-busy={savingMember}>
            <dl className={styles.memberDetailsFields}>
              <div>
                <dt>Role</dt>
                <dd>
                  {canEditActiveRole ? (
                    <div className={styles.roleEditor}>
                      <span className={styles.roleSelect}>
                        <select id="team-member-role" aria-label="Member role" className={styles.input}
                          value={selectedRole} disabled={savingMember || Boolean(resendingMemberId)}
                          onChange={event => { setRoleDraft(event.target.value); setMemberFeedback(null); }}>
                          {!memberRoleChoices.some(option => option.value === selectedRole) && <option value={selectedRole} disabled>{roleLabel(activeMember)}</option>}
                          {memberRoleChoices.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                        </select>
                        <ChevronDown size={15} aria-hidden="true" />
                      </span>
                    </div>
                  ) : <span className={styles.roleBadge} data-role={normalizeRole(activeMember.role)}>{roleLabel(activeMember)}</span>}
                </dd>
              </div>
              <div>
                <dt>Email</dt>
                <dd>
                  {activeMember.email ? (
                    <button
                      className={styles.emailButton}
                      type="button"
                      onClick={() => copyEmail(activeMember.email)}
                      aria-label={copiedEmail === activeMember.email ? `Copied ${activeMember.email}` : `Copy ${activeMember.email}`}
                      data-copied={copiedEmail === activeMember.email}
                    >
                      <Mail size={18} aria-hidden="true" />
                      <span>{activeMember.email}</span>
                      {copiedEmail === activeMember.email ? <Check size={17} aria-hidden="true" /> : <Copy size={17} aria-hidden="true" />}
                    </button>
                  ) : "No email available"}
                </dd>
              </div>
              <div>
                <dt>Groups</dt>
                <dd>
                  {!workspace || !activeMemberGrant ? <span className={styles.fieldHint}>{!workspace && !workspaceError ? 'Loading groups…' : 'Group information unavailable'}</span>
                    : activeMemberGrant.groups?.length ? <ul className={styles.profileGroups} aria-label="Assigned groups">
                      {[...activeMemberGrant.groups].sort((a,b)=>a.localeCompare(b)).map(group=><li key={group}><Users size={14} aria-hidden="true" /><span>{group}</span></li>)}
                    </ul> : <span className={styles.fieldHint}>No groups assigned</span>}
                </dd>
              </div>
            </dl>
            <MemberScope member={activeMember} workspace={workspace} />
            {(canEditActiveAccess || canEditActiveGroups) && workspace && <div className={styles.memberAccessForm}>
              <details className={styles.scopeEditor}><summary>Edit access and groups</summary>
                {canEditActiveAccess ? <AccessFields value={accessDraft} onChange={setAccessDraft} options={workspace.locations} instituteId={activeMember.assigned_institute}
                  allowAll={workspace.can_grant_all} disabled={savingMember || Boolean(resendingMemberId)} role={selectedRole} groupOptions={groupsForInstitute(activeMember.assigned_institute)} />
                  : <GroupDropdown options={groupsForInstitute(activeMember.assigned_institute)} value={accessDraft} onChange={setAccessDraft} disabled={savingMember || Boolean(resendingMemberId)} />}

              </details>
            </div>}
            {canInviteMembers && <div className={styles.memberControlsStatus}>
              <TeamControlsStatus workspace={workspace} error={workspaceError} onRetry={() => setWorkspaceAttempt(value => value + 1)} />
            </div>}
            {memberFeedback && <p className={styles.roleFeedback} role={memberFeedback.error ? 'alert' : 'status'}>{memberFeedback.error || memberFeedback.message}</p>}
          </form>
          {activeMember.id === currentUserId ? (
            <div className={styles.memberDetailsFooter}>
              <button className={styles.editProfileButton} type="button" onClick={() => {
                closeMemberDetails();
                setProfileEditorOpen(true);
              }}>
                <Camera size={16} aria-hidden="true" />
                Edit profile
              </button>
            </div>
          ) : canEditActiveRole || canEditActiveGroups || canManageMember(currentUserRole, currentUserId, activeMember, workspace) || canResendInvitation(currentUserRole, currentUserId, activeMember, workspace) ? (
            <div className={styles.memberDetailsFooter}>
              {resendFeedback?.memberId === activeMember.id ? (
                <p className={styles.resendFeedback} role={resendFeedback.error ? "alert" : "status"}>
                  {resendFeedback.error || resendFeedback.message}
                </p>
              ) : null}
              {canManageMember(currentUserRole, currentUserId, activeMember, workspace) && (
                <button className={styles.removeFromProfileButton} type="button" onClick={() => openRemoveConfirmation(activeMember)} disabled={savingMember || resendingMemberId === activeMember.id}>
                  <X size={16} aria-hidden="true" />
                  Remove
                </button>
              )}
              {canResendInvitation(currentUserRole, currentUserId, activeMember, workspace) ? (
                <button className={styles.resendInviteButton} type="button" onClick={() => resendInvite(activeMember)} disabled={savingMember || Boolean(resendingMemberId)}>
                  <Send size={16} aria-hidden="true" />
                  {resendingMemberId === activeMember.id ? "Sending..." : "Resend invite"}
                </button>
              ) : null}
              {(canEditActiveRole || canEditActiveGroups) && (
                <button className={styles.saveMemberButton} type="submit" form="team-member-form"
                  disabled={savingMember || Boolean(resendingMemberId) || (selectedRole === currentMemberRole && !((canEditActiveAccess || canEditActiveGroups) && accessChanged))}>
                  <Check size={16} aria-hidden="true" />
                  {savingMember ? "Saving…" : "Save"}
                </button>
              )}
            </div>
          ) : null}
        </dialog>
      ) : null}

      {profileEditorOpen && (
        <ProfileModal isOpen mode="edit" onClose={() => setProfileEditorOpen(false)} />
      )}

      {selectedMember ? (
        <dialog
          ref={removalDialogRef}
          className={`${styles.memberModal} ${styles.removalDialog}`}
          aria-labelledby="team-remove-title"
          {...getDialogBackdropProps(closeRemoveConfirmation)}
          aria-describedby="team-remove-description"
          onCancel={(event) => {
            event.preventDefault();
            closeRemoveConfirmation();
          }}
        >
          <form onSubmit={removeMember}>
            <div className={styles.modalHeader}>
              <h2 id="team-remove-title">Remove user?</h2>
              <button
                className={styles.iconButton}
                type="button"
                onClick={closeRemoveConfirmation}
                aria-label="Close removal confirmation"
                disabled={Boolean(savingAction)}
              >
                <X size={20} aria-hidden="true" />
              </button>
            </div>

            <div className={styles.removalProfile}>
              <ProfileAvatar className={styles.avatar} tone={getMemberTone(selectedMember)} profile={selectedMember} />
              <div>
                <h3>{selectedMemberName}</h3>
                {selectedMember.email ? <p>{selectedMember.email}</p> : null}
              </div>
            </div>

            <p id="team-remove-description" className={styles.removalDescription}>
              Type <strong>{selectedMemberName}</strong> to confirm.
            </p>
            <label className={styles.confirmationLabel} htmlFor="team-remove-name">
              {selectedMember.full_name ? "Full name" : "Email address"}
            </label>
            <input
              id="team-remove-name"
              className={styles.input}
              value={confirmationName}
              onChange={(event) => setConfirmationName(event.target.value)}
              placeholder={selectedMemberName}
              autoComplete="off"
              spellCheck={false}
              autoFocus
              disabled={Boolean(savingAction)}
            />

            {actionError ? <div className={styles.actionError} role="alert">{actionError}</div> : null}

            <div className={styles.confirmationActions}>
              <button
                className={styles.cancelButton}
                type="button"
                onClick={closeRemoveConfirmation}
                disabled={Boolean(savingAction)}
              >
                Cancel
              </button>
              <button
                className={styles.dangerButton}
                type="submit"
                disabled={Boolean(savingAction) || !canEditSelectedMember || !removalNameMatches}
              >
                <Trash2 size={16} aria-hidden="true" />
                {savingAction === "remove" ? "Removing..." : "Remove"}
              </button>
            </div>
          </form>
        </dialog>
      ) : null}

      {inviteOpen ? (
        <dialog
          ref={inviteDialogRef}
          className={`${styles.memberModal} ${styles.inviteModal}`}
          aria-modal="true"
          aria-labelledby="team-invite-title"
          {...getDialogBackdropProps(closeInviteModal)}
          onCancel={(event) => {
            event.preventDefault();
            closeInviteModal();
          }}
        >
          <form className={styles.inviteForm} onSubmit={sendInvite} aria-busy={inviteLoading}>
            <div className={styles.inviteModalHeader}>
              <div className={styles.inviteModalTitle}>
                <div className={styles.inviteIcon}>
                  <UserPlus size={17} aria-hidden="true" />
                </div>
                <h2 id="team-invite-title">Invite members</h2>
              </div>
              <button className={styles.iconButton} type="button" onClick={closeInviteModal} aria-label="Close" disabled={inviteLoading}>
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <div className={styles.inviteModalBody}>
              <div className={styles.inviteModalFields}>
                <label className={styles.inviteModalField}>
                  <span>Email addresses</span>
                  <textarea id="team-invite-emails" name="emails" className={styles.input} aria-label="Email addresses" rows={3}
                    value={inviteEmail} disabled={inviteLoading} inputMode="email" autoComplete="off"
                    onChange={event => setInviteEmail(event.target.value)} placeholder="name@organization.com, another@organization.com" required />
                  <span className={styles.fieldHint}>Separate emails with commas or new lines. Up to 25 people.</span>
                </label>
                {(canManageMembers || !['admin','checkit_admin'].includes(normalizeRole(currentUserRole))) && (
                <label className={styles.inviteModalField}>
                  <span>Role</span>
                  <span className={styles.inviteRoleSelect}>
                    <select
                      id="team-invite-role"
                      name="role"
                      className={styles.input}
                      value={inviteRoleValue}
                      onChange={(event) => setInviteRole(event.target.value)}
                      disabled={inviteLoading}
                      required
                    >
                      {!inviteRoleValue && <option value="" disabled>Choose a role</option>}
                      {inviteRoles.map((option) => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                      ))}
                    </select>
                    <ChevronDown size={16} aria-hidden="true" />
                  </span>
                </label>
                )}
              </div>
              {workspace && canManageMembers && <>
                {currentUserRole === 'checkit_admin' && <label className={styles.inviteInstitution}>Institution
                  <select className={styles.input} aria-label="Invite institution" value={selectedInstitute} disabled={inviteLoading} onChange={event => { setInviteInstitution(event.target.value); setInviteRole(''); setInviteAccess(current => ({ ...current, locations: [], groupsText: '' })); }}>
                    <option value="">Choose institution</option>{workspace.institutes.map(institute => <option key={institute.id} value={institute.id}>{institute.name}</option>)}
                  </select>
                </label>}
                <AccessFields value={inviteAccess} onChange={setInviteAccess} options={workspace.locations} instituteId={selectedInstitute}
                  allowAll={workspace.can_grant_all} disabled={inviteLoading} role={inviteRoleValue} groupOptions={inviteGroupOptions} groupLabel="Invite groups" />
              </>}
              <TeamControlsStatus workspace={workspace} error={workspaceError} onRetry={() => setWorkspaceAttempt(value => value + 1)} />
              {inviteResults.length > 0 && <ul className={styles.batchResults} aria-label="Invitation results">{inviteResults.map(result => <li key={result.email} data-sent={Boolean(result.sent)}>{result.email}: {result.sent ? 'Invited' : result.error}</li>)}</ul>}
              {inviteMessage ? <div className={styles.inviteSuccess} role="status">{inviteMessage}</div> : null}
              {inviteError ? <div className={styles.inviteError} role="alert">{inviteError}</div> : null}
            </div>

            <div className={styles.inviteModalFooter}>
              <button className={styles.cancelButton} type="button" onClick={closeInviteModal} disabled={inviteLoading}>
                Cancel
              </button>
              <button className={styles.primaryButton} type="submit" disabled={inviteLoading || !inviteEmail.trim() || !workspace}>
                <Send size={15} aria-hidden="true" />
                {inviteLoading ? "Sending..." : "Send invites"}
              </button>
            </div>
          </form>
        </dialog>
      ) : null}
    </main>
  );
};

export default TeamPage;
