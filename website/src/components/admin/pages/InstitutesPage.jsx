import React, { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Archive, ArchiveRestore, PanelRightOpen, Search, Building2, X } from 'lucide-react';
import supabase from '../../helper/SupabaseClients';
import { fetchOrganizationDirectory } from '../../../lib/organizationLifecycle.js';
import OrganizationLifecycleDialog from './OrganizationLifecycleDialog.jsx';
import OrganizationDetailsPanel from './OrganizationDetailsPanel.jsx';
import { usePortalProfile } from '../../../lib/portalProfile.js';
import { getAdminCollegePath } from '../routing/AdminRouteUtils';
import { getInstituteDisplayName, getInstituteSearchText } from '../data/InstituteNames.js';
import RemoveOrganizationDialog from './RemoveOrganizationDialog.jsx';
import styles from './InstitutesPage.module.css';

export default function InstitutesPage({ archived = false }) {
  const profile = usePortalProfile();
  const location = useLocation();
  const [rows, setRows] = useState([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedOrganization, setSelectedOrganization] = useState(null);
  const [removedName, setRemovedName] = useState('');
  const [lifecycleOrganization, setLifecycleOrganization] = useState(null);
  const [detailsOrganization, setDetailsOrganization] = useState(null);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (profile?.role !== 'checkit_admin') return;
    let active = true;
    setLoading(true); setError(''); setRows([]);
    void (async () => {
      try {
        const data = await fetchOrganizationDirectory(supabase);
        if (!active) return;
        setRows(data);
      } catch { if (active) setError('Organizations could not load.'); }
      finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, [profile?.id, profile?.role]);
  const visible = useMemo(() => {
    const tokens = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    return rows.filter(row => archived === Boolean(row.archived_at) && tokens.every(token => getInstituteSearchText(row).includes(token)));
  }, [rows, query, archived]);
  // The route also checks this role; never retain data while access changes.
  if (profile?.role !== 'checkit_admin') return null;
  return <main className={styles.page} aria-labelledby="institutes-title" data-page-loading={loading}>
    <header className={styles.header}>
      <h1 id="institutes-title">{archived ? 'Archived organizations' : 'Organizations'}</h1>
      <p className={styles.subtitle}>{loading ? (archived ? 'Archived organizations' : 'All organizations') : `${rows.filter(row => archived === Boolean(row.archived_at)).length} ${archived ? 'archived organizations' : 'organizations'}`}</p>
    </header>
    {notice && <p className={styles.successMessage} role="status">{notice}</p>}
    {removedName && <p className={styles.successMessage} role="status">{removedName} removed.</p>}
    {!removedName && typeof location.state?.createdOrganization === 'string' && <p className={styles.successMessage} role="status">{location.state.createdOrganization} created.</p>}
    <div className={styles.toolbar}>
      <label className={styles.search}><Search size={17} aria-hidden="true" />
        <input type="search" aria-label="Search organizations" placeholder="Search organizations" value={query} onChange={event => setQuery(event.target.value)} />
      </label>
    </div>
    <section aria-label="Organizations" aria-busy={loading}>
      {loading && <p role="status" className={styles.empty}>Loading organizations…</p>}
      {error && <p role="alert" className={styles.empty}>{error}</p>}
      {!loading && !error && <>
        <div className={styles.tableScroll}>
          <table className={`${styles.table} ${styles.institutionsTable}`}>
            <thead><tr><th scope="col">Organization</th><th scope="col">Areas</th><th scope="col">Locations</th><th scope="col"><span className={styles.visuallyHidden}>Actions</span></th></tr></thead>
            <tbody>{visible.map(institute => <tr key={institute.institute_id}>
              <th scope="row">
                <Link className={styles.institutionLink} aria-disabled={Boolean(institute.archived_at)} tabIndex={institute.archived_at ? -1 : undefined} onClick={event => { if (institute.archived_at) event.preventDefault(); }} to={institute.archived_at ? '/institutes' : getAdminCollegePath(encodeURIComponent(institute.institute_id))}>
                  <span className={styles.instituteIcon}><Building2 size={20} aria-hidden="true" /></span>
                  <span className={styles.institutionName}><span className={styles.name}>{getInstituteDisplayName(institute)}</span><span className={styles.secondary}>{institute.archived_at ? 'Archived' : institute.institute_id}</span></span>
                </Link>
              </th>
              <td className={styles.metric}>{institute.area_count != null ? Number(institute.area_count).toLocaleString() : '—'}</td>
              <td className={styles.metric}>{institute.location_count != null ? <>{Number(institute.location_count).toLocaleString()}<span className={styles.metricLabel}>{institute.location_label}</span></> : '—'}</td>
              <td><div className={styles.rowActions}><button type="button" className={styles.iconAction} onClick={() => setDetailsOrganization(institute)} aria-label={`Details for ${getInstituteDisplayName(institute)}`} title={`Details for ${getInstituteDisplayName(institute)}`}><PanelRightOpen size={16} aria-hidden="true" /></button><button type="button" className={styles.iconAction} disabled={institute.institute_id === 'rvbd290f'} onClick={() => setLifecycleOrganization(institute)} aria-label={`${institute.archived_at ? 'Restore' : 'Archive'} ${getInstituteDisplayName(institute)}`} title={`${institute.archived_at ? 'Restore' : 'Archive'} ${getInstituteDisplayName(institute)}`}>{institute.archived_at ? <ArchiveRestore size={16} aria-hidden="true" /> : <Archive size={16} aria-hidden="true" />}</button><button type="button" className={styles.removeAction} aria-label={`Remove ${getInstituteDisplayName(institute)}`} title={`Remove ${getInstituteDisplayName(institute)}`} onClick={() => setSelectedOrganization(institute)}><X size={16} aria-hidden="true" /></button></div></td>
            </tr>)}</tbody>
          </table>
        </div>
        {!visible.length && <div className={styles.empty}>
          <Building2 size={24} aria-hidden="true" />
          <p>{query.trim() ? 'No organizations match your search.' : 'No organizations are available yet.'}</p>
        </div>}
      </>}
    </section>
    {detailsOrganization && <OrganizationDetailsPanel organization={detailsOrganization} onClose={() => setDetailsOrganization(null)} />}
    {lifecycleOrganization && <OrganizationLifecycleDialog key={`${profile.id}:${lifecycleOrganization.institute_id}`} organization={lifecycleOrganization}
      onClose={() => setLifecycleOrganization(null)} onChanged={result => {
        // Refresh server metadata; never invent archive timestamps or counts.
        setLifecycleOrganization(null); setRemovedName(''); setNotice(`${result.full_name} ${result.archived ? 'archived' : 'restored'}.`);
        void fetchOrganizationDirectory(supabase).then(setRows).catch(() => { setRows([]); setError('Organizations could not load.'); });
      }} />}
    {selectedOrganization && <RemoveOrganizationDialog key={`${profile.id}:${selectedOrganization.institute_id}`} organization={selectedOrganization}
      onClose={() => setSelectedOrganization(null)}
      onRemoved={(id, name) => {
        setRows(current => current.filter(row => row.institute_id !== id));
        setSelectedOrganization(null); setRemovedName(name);
      }} />}
  </main>;
}
