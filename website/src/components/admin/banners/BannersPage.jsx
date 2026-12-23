import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Pencil, Plus, Search, Trash2 } from 'lucide-react';
import supabase from '../../helper/SupabaseClients';
import { BANNER_STATUSES, BUTTON_TYPES, bannerStatus, scheduleLabel, saveBanner, removeBanner } from '../../../lib/portalBanners.js';
import { useBannerCatalog } from './BannerAdminData.jsx';
import BannerCard from './BannerCard.jsx';
import styles from './Banners.module.css';
function Removal({ banner, busy, error, onCancel, onRemove }) {
  const dialog = useRef(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className={styles.dialog} aria-labelledby="remove-banner-title" onCancel={event => { event.preventDefault();if (!busy) onCancel(); }}>
    <h2 id="remove-banner-title">Remove banner?</h2><p>{banner.internal_name}</p>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    <div className={styles.actions}><button type="button" disabled={busy} onClick={onCancel}>Cancel</button><button type="button" className={styles.danger} disabled={busy} onClick={onRemove}>{busy ? 'Removing…' : 'Remove'}</button></div>
  </dialog>;
}
export default function BannersPage({ client = supabase }) {
  const catalog = useBannerCatalog(client);const navigate = useNavigate();
  const [search,setSearch] = useState('');const [status,setStatus] = useState('all');const [audience,setAudience] = useState('');const [buttonType,setButtonType] = useState('');
  const [busy,setBusy] = useState(false);const [stale,setStale] = useState(false);const [removing,setRemoving] = useState(null);const [notice,setNotice] = useState('');
  const pending = useRef(false);const alive = useRef(true);const [clientNow,tick] = useState(Date.now);
  useEffect(() => { alive.current=true;const timer=window.setInterval(()=>tick(Date.now()),30000);return()=>{alive.current=false;window.clearInterval(timer)}; },[]);
  const rows = catalog.data?.banners || []; const organizations=catalog.data?.organizations || [];
  const now=clientNow+(catalog.data ? Date.parse(catalog.data.server_now)-catalog.data.received_at : 0);
  const counts=Object.fromEntries(BANNER_STATUSES.map(value=>[value,value==='all'?rows.length:rows.filter(row=>bannerStatus(row,now)===value).length]));
  const query=search.trim().toLowerCase();
  const visible=rows.filter(row=>(status==='all'||bannerStatus(row,now)===status)
    && (!audience || (audience==='everyone'?row.audience_mode==='everyone':row.audience_mode==='everyone'||row.institute_ids.includes(audience.slice(4))))
    && (!buttonType||row.button_type===buttonType)
    && [row.internal_name,row.title,row.body,row.tag].some(value=>value.toLowerCase().includes(query)));
  const change = async (banner, remove = false) => {
    if (pending.current || stale) return;pending.current=true;setBusy(true);catalog.setError('');setNotice('');
    try {
      if (remove) { await removeBanner(client,banner);if(alive.current){catalog.setData(current=>({...current,banners:current.banners.filter(item=>item.id!==banner.id)}));setRemoving(null);setNotice('Banner removed.');} }
      else { const saved=await saveBanner(client,{...banner,enabled:!banner.enabled});if(alive.current){catalog.setData(current=>({...current,banners:current.banners.map(item=>item.id===saved.id?saved:item)}));setNotice(saved.enabled?'Banner turned on.':'Banner turned off.');} }
    } catch (failure) { if(alive.current){catalog.setError(failure.message);setStale(true);} }
    finally { pending.current=false;if(alive.current)setBusy(false); }
  };
  if (!catalog.allowed) return null;
  return <main className={styles.page} data-page-loading={catalog.loading} aria-labelledby="banners-title">
    <header className={styles.pageHeader}><div><h1 id="banners-title">Banners</h1><p>{audience.startsWith('org:')?organizations.find(org=>org.id===audience.slice(4))?.name||'Organization':'All organizations'} <span>{counts.live} live</span><span>{rows.length} in all</span></p></div><Link className={styles.primary} to="/institutes/banners/new"><Plus size={16} />New banner</Link></header>
    <p className={styles.description}>Announcements in customers’ sidebar. Each person sees one at a time, highest priority first, until they close it.</p>
    <div className={styles.toolbar}>
      <label className={styles.search}><Search size={17} /><input type="search" aria-label="Search banners" placeholder="Search banners" value={search} onChange={event=>setSearch(event.target.value)} /></label>
      <div className={styles.segments} role="group" aria-label="Banner status">{BANNER_STATUSES.map(value=><button key={value} type="button" aria-pressed={status===value} onClick={()=>setStatus(value)}>{value[0].toUpperCase()+value.slice(1)}{value!=='all'&&counts[value]>0?` ${counts[value]}`:''}</button>)}</div>
      <div className={styles.filters}><label>Shown to<select aria-label="Banner audience filter" value={audience} onChange={event=>setAudience(event.target.value)}><option value="">Anyone</option><option value="everyone">Everyone</option>{organizations.map(org=><option key={org.id} value={`org:${org.id}`}>{org.name}</option>)}</select></label><label>Button<select aria-label="Banner button filter" value={buttonType} onChange={event=>setButtonType(event.target.value)}><option value="">Any</option>{Object.entries(BUTTON_TYPES).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label></div>
    </div>
    {catalog.error&&<p role="alert" className={styles.error}>{catalog.error}</p>}{notice&&<p role="status" className={styles.notice}>{notice}</p>}
    {(stale||!catalog.data&&!catalog.loading)&&<button type="button" onClick={()=>{setStale(false);setRemoving(null);catalog.reload()}}>Reload banners</button>}
    {catalog.loading&&<p role="status">Loading banners…</p>}
    {!catalog.loading&&catalog.data&&<div className={styles.rows}>{visible.map(banner=>{
      const currentStatus=bannerStatus(banner,now);const names=banner.institute_ids.map(id=>organizations.find(org=>org.id===id)?.name||'Unavailable organization');
      return <article key={banner.id} className={styles.row} aria-label={banner.internal_name}>
        <div className={`${styles.rowPreview} ${currentStatus==='off'?styles.offPreview:''}`}><BannerCard banner={banner} preview /></div>
        <div className={styles.rowDetails}><div className={styles.rowTitle}><h2>{banner.internal_name}</h2><button type="button" className={styles.iconButton} aria-label={`Edit ${banner.internal_name}`} disabled={busy||stale} onClick={()=>navigate(`/institutes/banners/${banner.id}`)}><Pencil size={16}/></button><button type="button" className={styles.iconButton} aria-label={`Remove ${banner.internal_name}`} disabled={busy||stale} onClick={()=>setRemoving(banner)}><Trash2 size={16}/></button></div>
          <dl className={styles.metadata}><div><dt>Status</dt><dd><span className={`${styles.status} ${styles[currentStatus]}`}>{currentStatus[0].toUpperCase()+currentStatus.slice(1)}</span></dd></div><div><dt>Shown to</dt><dd title={names.join(', ')}>{banner.audience_mode==='everyone'?'Everyone':names.length<=2?names.join(', '):`${names.length} organizations`}</dd></div><div><dt>When</dt><dd>{scheduleLabel(banner)}</dd></div><div><dt>Closed by</dt><dd>{banner.closed_count} {banner.closed_count===1?'person':'people'}</dd></div></dl>
        </div><button type="button" role="switch" aria-checked={banner.enabled} aria-label={`${banner.enabled?'Turn off':'Turn on'} ${banner.internal_name}`} className={styles.switch} disabled={busy||stale} onClick={()=>void change(banner)}><span/></button>
      </article>;
    })}{!visible.length&&<p className={styles.empty}>{rows.length?'No banners match these filters.':'No banners yet.'}</p>}</div>}
    {removing&&<Removal banner={removing} busy={busy} error={catalog.error} onCancel={()=>setRemoving(null)} onRemove={()=>void change(removing,true)}/>}
  </main>;
}
