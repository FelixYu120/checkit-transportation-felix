import { definitionDraftKey, locationAreaOptions, locationParentId, retainLocationsInAreas } from './TeamManagement.js';
import React, { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, Plus, Search, Users, X } from 'lucide-react';
import styles from './TeamPage.module.css';

const placeKey = place => `${place.kind}:${place.id}`;
export function LocationDropdown({ kind, label, available, value, onChange, disabled, includeKinds = [kind], emptyMessage }) {
  const [search, setSearch] = useState('');
  const places = available.filter(place => includeKinds.includes(place.kind)).sort((a, b) => a.label.localeCompare(b.label));
  const visible = places.filter(place => place.label.toLowerCase().includes(search.trim().toLowerCase()));
  return <details className={styles.locationDropdown}>
    <summary aria-disabled={disabled} onClick={event => { if (disabled) event.preventDefault(); }}>
      <span>{label}</span><span className={styles.selectionCount}>{value.locations.filter(place => includeKinds.includes(place.kind)).length} selected</span><ChevronDown size={16} aria-hidden="true" />
    </summary>
    <div className={styles.locationDropdownPanel}>
      <label className={styles.locationSearch}><Search size={15} aria-hidden="true" />
        <input type="search" aria-label={`Search ${label.toLowerCase()}`} value={search} placeholder={`Search ${label.toLowerCase()}`} disabled={disabled}
          onChange={event => setSearch(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} />
      </label>
      <div className={styles.locationOptions}>{visible.map(place => <label className={styles.locationChoice} key={placeKey(place)}>
        <input type="checkbox" aria-label={place.label} disabled={disabled || place.disabled} checked={value.locations.some(selected => placeKey(selected) === placeKey(place))}
          onChange={event => onChange({ ...value, locations: event.target.checked ? [...value.locations, {kind:place.kind,id:place.id}] : value.locations.filter(selected => placeKey(selected) !== placeKey(place)) })} />
        <span>{place.label}</span>
      </label>)}{!visible.length && <p className={styles.fieldHint}>{places.length ? 'No matching locations.' : emptyMessage || 'No assignable locations are available.'}</p>}</div>
    </div>
  </details>;
}


function BuildingRoomDropdown({ available, areas, value, onChange, disabled }) {
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const selected = place => value.locations.some(grant => placeKey(grant) === placeKey(place));
  const buildings = new Map(available.filter(place => place.kind === 'building').map(place => [place.id, place]));
  for (const room of available.filter(place => place.kind === 'room')) if (!buildings.has(room.building_id)) buildings.set(room.building_id, {
    kind:'building',id:room.building_id,name:room.building_label,label:room.building_label,parent_id:room.parent_id,navigationOnly:true,
  });
  const toggle = (place, checked) => {
    const next = checked ? [...value.locations,{kind:place.kind,id:place.id}] : value.locations.filter(grant => placeKey(grant) !== placeKey(place));
    const compact = next.filter(grant => {
      if (grant.kind === 'campus') return true;
      const option = available.find(item => placeKey(item) === placeKey(grant));
      return !next.some(parent => (parent.kind === 'campus' && parent.id === option?.parent_id) ||
        (grant.kind === 'room' && parent.kind === 'building' && parent.id === option?.building_id));
    });
    onChange({...value,locations:compact});
  };
  const visibleAreas = locationAreaOptions(available).filter(area => areas.includes(area.id));
  return <details className={styles.locationDropdown}>
    <summary><span>Buildings and rooms</span><span className={styles.selectionCount}>{value.locations.length} selected</span><ChevronDown size={16} aria-hidden="true" /></summary>
    <div className={styles.locationDropdownPanel}>
      <label className={styles.locationSearch}><Search size={15} aria-hidden="true" /><input type="search" aria-label="Search buildings" placeholder="Search buildings or rooms" value={search} disabled={disabled} onChange={event=>setSearch(event.target.value)} onKeyDown={event=>{if(event.key==='Enter')event.preventDefault();}} /></label>
      <div className={styles.locationTree}>
        {visibleAreas.map(area => {
          const broad=available.find(place=>place.kind==='campus' && place.id===area.id);
          const branches=[...buildings.values()].filter(building=>building.parent_id===area.id).sort((a,b)=>a.label.localeCompare(b.label)).map(building=>({building,rooms:available.filter(room=>room.kind==='room' && room.building_id===building.id)})).filter(({building,rooms})=>!query || building.label.toLowerCase().includes(query) || rooms.some(room=>room.label.toLowerCase().includes(query)));
          if (query && !branches.length && !area.label.toLowerCase().includes(query)) return null;
          return <section className={styles.locationArea} key={area.id}>
            <h4>{area.label}</h4>
            {broad && <label className={styles.locationChoice}><input type="checkbox" aria-label={`All buildings in ${area.label}`} checked={selected(broad)} disabled={disabled} onChange={event=>toggle(broad,event.target.checked)} /><span>All buildings in {area.label}</span></label>}
            {branches.map(({building,rooms})=>{
              const all=selected(building) || (broad && selected(broad));
              const shownRooms=rooms.filter(room=>!query || building.label.toLowerCase().includes(query) || room.label.toLowerCase().includes(query));
              return <details className={styles.locationBranch} key={building.id} open={query || rooms.some(selected) ? true : undefined}>
                <summary><ChevronDown size={15} aria-hidden="true" /><span>{building.name || building.label.split(' / ').at(-1)}</span><span className={styles.selectionCount}>{rooms.length} {rooms.length === 1 ? 'room' : 'rooms'}</span></summary>
                <div className={styles.locationBranchContents}>
                  {!building.navigationOnly && <label className={styles.locationChoice}><input type="checkbox" aria-label={building.label} checked={Boolean(all)} disabled={disabled || Boolean(broad && selected(broad))} onChange={event=>toggle(building,event.target.checked)} /><span>All rooms in this building</span></label>}
                  {shownRooms.map(room=><label className={styles.locationChoice} key={room.id}><input type="checkbox" aria-label={room.label} checked={Boolean(selected(room) || all)} disabled={disabled || all} onChange={event=>toggle(room,event.target.checked)} /><span>{room.name || room.label.split(' / ').at(-1)}</span></label>)}
                  {!rooms.length && <p className={styles.fieldHint}>No rooms available.</p>}
                </div>
              </details>;
            })}
          </section>;
        })}
        {!areas.length && <p className={styles.fieldHint}>Choose campuses first.</p>}
        {areas.length>0 && query && ![...buildings.values(),...available.filter(place=>place.kind==='room')].some(place=>areas.includes(place.parent_id) && place.label.toLowerCase().includes(query)) && <p className={styles.fieldHint}>No matching buildings or rooms.</p>}
      </div>
    </div>
  </details>;
}

export function ScopeLocationPicker({ available, value, onChange, disabled, platform = 'occupancy' }) {
  const areaOptions = locationAreaOptions(available);
  const [areas, setAreas] = useState(() => [...new Set(value.locations.map(place => locationParentId(place, available)).filter(Boolean))]);
  const areaValue = { locations:areas.map(id => ({kind:'campus',id})) };
  const areaLabel = platform === 'traffic' ? 'Areas' : 'Campuses';
  const children = platform === 'traffic' ? [{kind:'corridor',label:'Lanes'},{kind:'building',label:'Buildings'}] : [{kind:'building',label:'Buildings'}];
  const childTypes = children.filter((type, index) => available.some(place => place.kind === type.kind) || (index === 0 && !available.some(place => children.some(child => child.kind === place.kind))));
  return <>
    <LocationDropdown kind="campus" label={areaLabel} available={areaOptions} value={areaValue} disabled={disabled}
      onChange={next => {
        const ids=next.locations.map(place=>place.id);setAreas(ids);
        onChange({...value,locations:retainLocationsInAreas(value.locations,ids,available)});
      }} />
    {platform === 'occupancy' ? <BuildingRoomDropdown available={available} areas={areas} value={value} onChange={onChange} disabled={disabled} /> : childTypes.map(type => {
      const broad=available.filter(place=>place.kind==='campus' && areas.includes(place.id)).map(place=>({...place,label:`All ${type.label.toLowerCase()} in ${place.label}`}));
      const places=available.filter(place=>place.kind===type.kind && areas.includes(place.parent_id)).map(place=>({...place,disabled:value.locations.some(grant=>grant.kind==='campus' && grant.id===place.parent_id)}));
      return <LocationDropdown key={type.kind} kind={type.kind} includeKinds={['campus',type.kind]} label={type.label} available={[...broad,...places]} value={value} disabled={disabled}
        emptyMessage={areas.length ? 'No available locations in the selected areas.' : `Choose ${areaLabel.toLowerCase()} first.`}
        onChange={next => onChange({...next,locations:next.locations.filter(place=>place.kind==='campus' || !next.locations.some(parent=>parent.kind==='campus' && parent.id===locationParentId(place,available)))})} />;
    })}
    {!areaOptions.length && <p className={styles.fieldHint}>Location hierarchy is unavailable. Reload team controls.</p>}
  </>;
}

export function SaveConfirmation({ message }) {
  if (!message) return null;
  return <div className={styles.saveConfirmation} role="status" aria-live="polite"><Check size={18} aria-hidden="true" /><span>{message}</span></div>;
}

export function GroupDropdown({ options = [], value, onChange, disabled, label = 'Member groups' }) {
  const inputName = useId();
  const selected = value.groupsText.split(',').map(name => name.trim()).filter(Boolean);
  const normalized = selected.map(name => name.toLowerCase());
  const choices = [...options, ...selected.filter(name => !options.some(group => group.name.toLowerCase() === name.toLowerCase())).map(name => ({name, scope_configured:false, unavailable:true}))];
  const choose = group => {
    const names = group ? [group.name] : [];
    const groups = choices.filter(option => names.some(name => name.toLowerCase() === option.name.toLowerCase()));
    const all = groups.some(group => group.access_mode === 'all');
    const locations = [...new Map(groups.flatMap(group => group.locations || []).map(place => [placeKey(place), place])).values()];
    onChange({ ...value, groupsText: names.join(', '), access_mode: all ? 'all' : 'selected', locations: all ? [] : locations });
  };
  return <fieldset className={styles.inviteGroupField} disabled={disabled}>
    <legend>Group</legend><details className={styles.locationDropdown}>
      <summary aria-label={label} aria-disabled={disabled} onClick={event => { if (disabled) event.preventDefault(); }}>
        <span>{selected.length ? selected.join(', ') : 'Select a group'}</span><span className={styles.selectionCount}>{selected.length} selected</span><ChevronDown size={16} aria-hidden="true" />
      </summary>
      <div className={styles.locationDropdownPanel}><div className={styles.locationOptions}>
        <label className={styles.locationChoice}><input type="radio" name={inputName} aria-label="No group" checked={!selected.length} disabled={disabled} onChange={() => choose(null)} /><span>No group</span></label>
        {choices.map(group => { const checked = selected.length === 1 && normalized.includes(group.name.toLowerCase()); return <label className={styles.locationChoice} key={group.name}>
          <input type="radio" name={inputName} aria-label={`Group ${group.name}`} checked={checked} disabled={disabled || (!checked && (!group.scope_configured || group.assignable === false))}
            onChange={() => choose(group)} />
          <span>{group.name}{group.unavailable ? ' — group unavailable' : !group.scope_configured ? ' — locations not set' : ''}</span>
        </label>; })}
        {!choices.length && <p className={styles.fieldHint}>No groups available. Create one in Manage groups.</p>}
        {selected.length > 1 && <p className={styles.fieldHint}>Choose one group to replace the current assignments.</p>}
        {choices.some(group=>!group.scope_configured && !group.unavailable) && <p className={styles.fieldHint}>Set locations in Manage groups before assigning an unconfigured group.</p>}
      </div></div>
    </details>
  </fieldset>;
}

export function ManagerSelect({ children, ...props }) {
  return <span className={styles.managerSelect}>
    <select {...props} className={styles.input}>{children}</select>
    <ChevronDown size={16} aria-hidden="true" />
  </span>;
}


export function UnsavedChangesDialog({ kind, saving, error, onSave, onDiscard, onCancel }) {
  const dialog = useRef(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className={`${styles.memberModal} ${styles.unsavedModal}`} aria-labelledby="unsaved-definition-title"
    onCancel={event=>{event.preventDefault();event.stopPropagation();if(!saving)onCancel();}}
    onPointerDown={event=>event.stopPropagation()} onClick={event=>event.stopPropagation()}>
    <h2 id="unsaved-definition-title">Save your changes?</h2>
    <p>You have unsaved changes to this {kind}.</p>
    {error && <p role="alert">{error}</p>}
    <div className={styles.unsavedActions}>
      <button type="button" className={styles.cancelButton} disabled={saving} onClick={onCancel} autoFocus>Keep editing</button>
      <button type="button" className={styles.removeFromProfileButton} disabled={saving} onClick={onDiscard}>Discard and exit</button>
      <button type="button" className={styles.saveMemberButton} disabled={saving} onClick={onSave}>{saving?'Saving…':'Save and exit'}</button>
    </div>
  </dialog>;
}

export function GroupManager({ workspace, institutionId, platform, onClose, onSave, onDelete }) {
  const dialog = useRef(null), request = useRef(false), backdropStart = useRef(false);
  const [institute, setInstitute] = useState(institutionId || workspace.institutes[0]?.id || '');
  const [id, setId] = useState(''), [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const baseline = useRef(definitionDraftKey({name:'',access_mode:'selected'}));
  const [exitRequested, setExitRequested] = useState(false);
  const [scope, setScope] = useState({access_mode:workspace.can_grant_all?'all':'selected',locations:[]});
  const [feedback, setFeedback] = useState(null), [saving, setSaving] = useState(false), [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const existing = workspace.group_catalog?.find(group => group.id === id);
  const editable = !existing || existing.editable;
  const open = (groupId, create = false) => {
    setCreating(create);
    const group = workspace.group_catalog?.find(entry => entry.id === groupId);
    const next={name:group?.name || '',access_mode:group?.access_mode || 'selected',locations:group?.locations || []};
    baseline.current=definitionDraftKey(next);setExitRequested(false);
    setId(groupId); setName(next.name); setScope({access_mode:next.access_mode,locations:next.locations}); setFeedback(null); setConfirmDelete(false);
  };
  const submit = async (event, remove = false) => {
    event.preventDefault();
    if (request.current || !editable || (!existing && !creating)) return false;
    request.current = true; setSaving(true); setFeedback(null);
    try {
      if (remove) { await onDelete(existing); open(''); setFeedback({message:'Group deleted'}); }
      else {
        if (!name.trim() || name.includes(',')) throw new Error('Enter a group name without commas.');
        if (scope.access_mode === 'selected' && !scope.locations.length) throw new Error('Choose at least one location.');
        const saved = await onSave({ id:existing?.id,version:existing?.version,institute_id:institute,name:name.trim(),...scope });
        baseline.current=definitionDraftKey(saved);setName(saved.name);setScope({access_mode:saved.access_mode,locations:saved.locations});
        setCreating(false); setId(saved.id); setFeedback({message:saved.refreshWarning || 'Group saved successfully.'});
      }
      return true;
    } catch(error) { setFeedback({error:error.message || 'Group could not be saved.'}); return false; }
    finally { request.current=false;setSaving(false);setConfirmDelete(false); }
  };
  const available = workspace.locations.filter(place => place.institute_id === institute);
  const dirty = (existing || creating) && definitionDraftKey({name,...scope}) !== baseline.current;
  const close = () => { if (request.current || exitRequested) return; if (dirty) setExitRequested(true); else onClose(); };
  return <dialog ref={dialog} className={`${styles.memberModal} ${styles.rolesModal}`} aria-labelledby="team-groups-title" onCancel={event=>{event.preventDefault();close();}}
    onPointerDown={event=>{const box=event.currentTarget.getBoundingClientRect();backdropStart.current=event.target===event.currentTarget && (event.clientX<box.left || event.clientX>box.right || event.clientY<box.top || event.clientY>box.bottom);}}
    onClick={event=>{const box=event.currentTarget.getBoundingClientRect();const outside=event.target===event.currentTarget && (event.clientX<box.left || event.clientX>box.right || event.clientY<box.top || event.clientY>box.bottom);if(backdropStart.current && outside)close();backdropStart.current=false;}}>
    <div className={styles.memberDetailsHeader}><div className={styles.managerHeading}><span className={styles.managerHeadingIcon}><Users size={20} aria-hidden="true" /></span><h2 id="team-groups-title">Manage groups</h2></div><button type="button" className={styles.iconButton} aria-label="Close manage groups" disabled={saving} onClick={close}><X size={20} aria-hidden="true" /></button></div>
    <form className={styles.customRoleForm} onSubmit={submit}>
      <label>Institution<ManagerSelect aria-label="Group institution" value={institute} disabled={saving} onChange={event=>{setInstitute(event.target.value);open('');}}>{workspace.institutes.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</ManagerSelect></label>
      <div className={styles.definitionChooser}>
        <label>Existing groups<ManagerSelect aria-label="Group to edit" value={id} disabled={saving} onChange={event=>open(event.target.value)}>
          <option value="" disabled>{workspace.group_catalog?.some(group=>group.institute_id===institute)?'Select a group':'No groups yet'}</option>
          {workspace.group_catalog?.filter(group=>group.institute_id===institute).sort((a,b)=>a.name.localeCompare(b.name)).map(group=><option key={group.id} value={group.id}>{group.name}</option>)}
        </ManagerSelect></label>
        <button className={styles.definitionAddButton} type="button" disabled={saving || !institute} onClick={()=>open('',true)}><Plus size={16} aria-hidden="true" /><span>Add group</span></button>
      </div>
      {feedback?.error && <p role="alert">{feedback.error}</p>}
      {(existing || creating) && <section className={styles.definitionEditor}>
      <fieldset className={styles.groupDefinition} disabled={saving || !editable}>
        <label>Name<input className={styles.input} aria-label="Group name" maxLength={40} value={name} required onChange={event=>setName(event.target.value)} /></label>
        <label>Location access<ManagerSelect aria-label="Group location access" value={scope.access_mode} onChange={event=>setScope({access_mode:event.target.value,locations:[]})}>
          <option value="all" disabled={!workspace.can_grant_all}>All locations in this institution</option><option value="selected">Selected locations</option>
        </ManagerSelect></label>
        {scope.access_mode === 'selected' && <div className={styles.locationChoices}><ScopeLocationPicker key={`${institute}:${id || 'new'}`} platform={platform} available={available} value={scope} onChange={setScope} disabled={saving || !editable} /></div>}
      </fieldset>
      {existing && <p className={styles.fieldHint}>{existing.scope_configured ? 'Location changes apply to every member of this group.' : 'Set locations to activate access for this existing group.'}</p>}
      {!editable && <p className={styles.fieldHint}>A System Admin must manage this group’s scope or members.</p>}

      {confirmDelete && <p className={styles.roleDeleteConfirmation}>Delete {existing?.name}? Assigned groups must be reassigned first.</p>}
      <div className={styles.customRoleActions}>
        {existing && <button type="button" className={styles.removeFromProfileButton} disabled={saving || !editable} onClick={event=>confirmDelete?submit(event,true):setConfirmDelete(true)}>{confirmDelete?'Confirm delete group':'Delete group'}</button>}
        {confirmDelete && <button type="button" disabled={saving} className={styles.cancelButton} onClick={()=>setConfirmDelete(false)}>Cancel</button>}
        <button type="submit" className={styles.saveMemberButton} disabled={saving || !editable || !institute}>{saving?'Saving…':'Save group'}</button>
      </div>
      </section>}
    </form>
    <SaveConfirmation message={feedback?.message} />
    {exitRequested && <UnsavedChangesDialog kind="group" saving={saving} error={feedback?.error}
      onCancel={()=>{if(!request.current)setExitRequested(false);}} onDiscard={()=>{if(!request.current)onClose();}}
      onSave={async event=>{if(await submit(event))onClose();}} />}
  </dialog>;
}
