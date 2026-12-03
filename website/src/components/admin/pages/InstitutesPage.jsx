import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, Building2 } from 'lucide-react';
import supabase from '../../helper/SupabaseClients';
import { fetchInstituteCatalog } from '../../../lib/instituteCatalog.js';
import { usePortalProfile } from '../../../lib/portalProfile.js';
import { getAdminCollegePath } from '../routing/AdminRouteUtils';
import { getInstituteDisplayName, getInstituteSearchText } from '../data/InstituteNames.js';
import styles from './InstitutesPage.module.css';

export default function InstitutesPage() {
  const profile = usePortalProfile();
  const [rows, setRows] = useState([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    if (profile?.role !== 'checkit_admin') return;
    let active = true;
    setLoading(true); setError(''); setRows([]);
    void (async () => {
      try {
        const data = await fetchInstituteCatalog(supabase);
        if (!active) return;
        setRows(data);
      } catch { if (active) setError('Locations could not load.'); }
      finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, [profile?.id, profile?.role]);
  const visible = useMemo(() => {
    const tokens = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    return rows.filter(row => tokens.every(token => `${getInstituteSearchText(row)} ${(row.area_names || []).join(' ').toLowerCase()}`.includes(token)));
  }, [rows, query]);
  // The route also checks this role; never retain data while access changes.
  if (profile?.role !== 'checkit_admin') return null;
  return <main className={styles.page} aria-labelledby="institutes-title">
    <div className={styles.content}>
      <header className={styles.header}>
        <h1 id="institutes-title">All locations</h1>
        {!loading && !error && <span className={styles.count}>{rows.length} {rows.length === 1 ? 'location' : 'locations'}</span>}
      </header>
      <div className={styles.toolbar}>
        <label className={styles.search}><Search size={18} aria-hidden="true" />
          <input type="search" aria-label="Search locations" placeholder="Search locations" value={query} onChange={event => setQuery(event.target.value)} />
        </label>
      </div>
      <section aria-label="Locations" aria-busy={loading}>
        {loading && <p role="status" className={styles.empty}>Loading locations…</p>}
        {error && <p role="alert" className={styles.empty}>{error}</p>}
        {!loading && !error && <>
          <ul className={styles.grid}>
            {visible.map(institute => <li key={institute.institute_id}>
              <Link className={styles.card} to={getAdminCollegePath(encodeURIComponent(institute.institute_id))}>
                <div className={styles.cardHeader}>
                  <span className={styles.instituteIcon}><Building2 size={24} aria-hidden="true" /></span>
                </div>
                <h2 title={getInstituteDisplayName(institute)}>{getInstituteDisplayName(institute)}</h2>
                {(institute.area_count != null || institute.location_count != null) && <dl className={styles.metrics}>
                  {institute.area_count != null && <div><dt>Areas</dt><dd>{Number(institute.area_count).toLocaleString()}</dd></div>}
                  {institute.location_count != null && <div><dt>{institute.location_label}</dt><dd>{Number(institute.location_count).toLocaleString()}</dd></div>}
                </dl>}
                {institute.area_names?.length > 0 && <div className={styles.areaPreview}>
                  <span className={styles.previewLabel}>Areas</span>
                  <ul className={styles.areaNames}>
                    {institute.area_names.map(name => <li key={name} title={name}>{name}</li>)}
                    {institute.area_count > institute.area_names.length && <li className={styles.moreAreas}>+{institute.area_count - institute.area_names.length} more</li>}
                  </ul>
                </div>}
                {institute.area_count === 0 && institute.location_count === 0 && <p className={styles.cardEmpty}>No locations yet</p>}
              </Link>
            </li>)}
          </ul>
          {!visible.length && <p className={styles.empty}>{query ? 'No locations match your search.' : 'No locations are available yet.'}</p>}
        </>}
      </section>
    </div>
  </main>;
}
