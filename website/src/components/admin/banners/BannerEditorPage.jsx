import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import supabase from '../../helper/SupabaseClients';
import { BUTTON_TYPES, newBanner, saveBanner } from '../../../lib/portalBanners.js';
import { useBannerCatalog } from './BannerAdminData.jsx';
import BannerCard from './BannerCard.jsx';
import styles from './Banners.module.css';
function localDate(value) { if (!value)return '';const date=new Date(value);const shifted=new Date(date.getTime()-date.getTimezoneOffset()*60000);return shifted.toISOString().slice(0,16); }
function Toggle({label,description,checked,onChange,disabled}) { return <label className={styles.setting}><span><strong>{label}</strong><small>{description}</small></span><input type="checkbox" role="switch" checked={checked} onChange={event=>onChange(event.target.checked)} disabled={disabled}/></label>; }
export default function BannerEditorPage({ client = supabase }) {
  const { bannerId }=useParams();const navigate=useNavigate();const catalog=useBannerCatalog(client);
  const [draft,setDraft]=useState(null);const [organizationQuery,setOrganizationQuery]=useState('');const [saving,setSaving]=useState(false);const [stale,setStale]=useState(false);const [error,setError]=useState('');
  const pending=useRef(false);const alive=useRef(true);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[]);
  useEffect(()=>{if(!catalog.data)return;setDraft(bannerId?catalog.data.banners.find(row=>row.id===bannerId)||null:newBanner());setError('');setStale(false)},[catalog.data,bannerId]);
  const update=(key,value)=>setDraft(current=>({...current,[key]:value}));
  const submit=async event=>{
    event.preventDefault();if(!draft||pending.current||stale)return;pending.current=true;setSaving(true);setError('');
    try {await saveBanner(client,draft);if(alive.current)navigate('/institutes/banners');}
    catch(failure){if(alive.current){setError(failure.message);if(failure.code==='RECORD_CHANGED')setStale(true)}}
    finally{pending.current=false;if(alive.current)setSaving(false)}
  };
  if(!catalog.allowed)return null;
  const exists=Boolean(catalog.data?.banners.some(row=>row.id===bannerId));
  const initializing=Boolean(catalog.data&&!draft&&(!bannerId||exists));
  const orgs=(catalog.data?.organizations||[]).filter(org=>org.name.toLowerCase().includes(organizationQuery.trim().toLowerCase()));
  return <main className={styles.page} data-page-loading={catalog.loading||initializing} aria-labelledby="banner-editor-title">
    <form onSubmit={submit} aria-busy={saving}>
      <header className={styles.pageHeader}><h1 id="banner-editor-title">{bannerId?'Edit banner':'New banner'}</h1><div className={styles.actions}><button type="button" disabled={saving} onClick={()=>navigate('/institutes/banners')}>Cancel</button><button className={styles.primary} type="submit" disabled={saving||stale||!draft}>{saving?'Saving…':bannerId?'Save banner':'Create banner'}</button></div></header>
      {(error||catalog.error)&&<p role="alert" className={styles.error}>{error||catalog.error}</p>}
      {!catalog.loading&&(!catalog.data||bannerId&&!exists)&&<p className={styles.error}>This banner is unavailable. <button type="button" onClick={()=>catalog.reload()}>Reload</button></p>}
      {stale&&<button type="button" onClick={()=>catalog.reload()}>Reload banner</button>}
      {catalog.loading&&<p role="status">Loading banner…</p>}
      {draft&&<div className={styles.editorGrid}><fieldset className={styles.editorFields} disabled={saving||stale}>
        <section className={styles.section}><h2>Content</h2><div className={styles.sectionBody}>
          <label className={styles.field}><span>Internal name <small>Only System Admins see this</small></span><input value={draft.internal_name} onChange={event=>update('internal_name',event.target.value)} maxLength={150} required /></label>
          <div className={styles.contentFields}><label className={styles.field}><span>Tag <small>Optional</small></span><input value={draft.tag} onChange={event=>update('tag',event.target.value)} maxLength={40}/></label><label className={styles.field}><span>Title <small>{draft.title.length}/60</small></span><input value={draft.title} onChange={event=>update('title',event.target.value)} maxLength={60} required/></label></div>
          <label className={styles.field}><span>Text <small>{draft.body.length}/220</small></span><textarea value={draft.body} onChange={event=>update('body',event.target.value)} maxLength={220} rows={4} required/></label>
        </div></section>
        <section className={styles.section}><h2>Button</h2><div className={styles.sectionBody}><div className={styles.segments} role="group" aria-label="Banner button type">{Object.entries(BUTTON_TYPES).map(([key,label])=><button type="button" key={key} aria-pressed={draft.button_type===key} onClick={()=>setDraft(current=>({...current,button_type:key,button_label:key==='none'?'':current.button_label||label,button_url:key==='none'?'':current.button_url}))}>{label}</button>)}</div>
          {draft.button_type!=='none'&&<><label className={styles.field}><span>Label</span><input required maxLength={60} value={draft.button_label} onChange={event=>update('button_label',event.target.value)}/></label><label className={styles.field}><span>{draft.button_type==='book_call'?'Calendar URL':draft.button_type==='changelog'?'Changelog URL':'URL'}</span><input required maxLength={2000} value={draft.button_url} onChange={event=>update('button_url',event.target.value)} placeholder="https://… or /page"/></label></>}
        </div></section>
        <section className={styles.section}><h2>Audience</h2><div className={styles.sectionBody}><div className={styles.segments} role="group" aria-label="Banner audience">{[['everyone','Everyone'],['selected','Chosen organizations']].map(([key,label])=><button type="button" key={key} aria-pressed={draft.audience_mode===key} onClick={()=>setDraft(current=>({...current,audience_mode:key,institute_ids:key==='everyone'?[]:current.institute_ids}))}>{label}</button>)}</div>
          {draft.audience_mode==='selected'&&<><label className={styles.field}>Search organizations<input type="search" value={organizationQuery} onChange={event=>setOrganizationQuery(event.target.value)} /></label><p className={styles.muted}>{draft.institute_ids.length} selected</p><div className={styles.organizations}>{orgs.map(org=><label key={org.id}><input type="checkbox" checked={draft.institute_ids.includes(org.id)} onChange={event=>update('institute_ids',event.target.checked?[...draft.institute_ids,org.id]:draft.institute_ids.filter(id=>id!==org.id))}/>{org.name}{org.archived?' (Archived)':''}</label>)}{!orgs.length&&<p>No matching organizations.</p>}</div></>}
        </div></section>
        <section className={styles.section}><h2>Schedule</h2><div className={`${styles.sectionBody} ${styles.scheduleFields}`}><label className={styles.field}>From<input type="datetime-local" value={localDate(draft.starts_at)} onChange={event=>update('starts_at',event.target.value?new Date(event.target.value).toISOString():null)}/><small>Blank: right away</small></label><label className={styles.field}>Until<input type="datetime-local" value={localDate(draft.ends_at)} onChange={event=>update('ends_at',event.target.value?new Date(event.target.value).toISOString():null)}/><small>Blank: no end</small></label><label className={styles.field}><span>Priority <small>Higher shows first</small></span><input type="number" min={-100000} max={100000} step="1" required value={draft.priority} onChange={event=>update('priority',event.target.value===''?'':Number(event.target.value))}/></label><p className={styles.timezone}>Times shown in {Intl.DateTimeFormat().resolvedOptions().timeZone}.</p></div></section>
        <section className={styles.section}><h2>Settings</h2><div className={styles.sectionBody}>
          <Toggle label="On" description="Off keeps it here without showing it to anyone." checked={draft.enabled} onChange={value=>update('enabled',value)}/>
          <Toggle label="People can close it" description="Closed banners move to notifications, where people can bring them back." checked={draft.dismissible} onChange={value=>update('dismissible',value)}/>
          <Toggle label="Show at every sign-in" description="Off: once closed, it stays closed on every device." checked={draft.repeat_sign_in} onChange={value=>update('repeat_sign_in',value)}/>
        </div></section>
      </fieldset><aside className={`${styles.section} ${styles.preview}`}><h2>Preview</h2><div className={styles.sectionBody}><div className={styles.previewSidebar}><BannerCard banner={draft} preview/><span/><span/></div><p className={styles.muted}>Actual size, as it sits at the bottom of the Locations sidebar.</p></div></aside></div>}
    </form>
  </main>;
}
