import React, { useEffect, useRef, useState } from 'react';
import supabase from '../../helper/SupabaseClients';
import { usePortalProfile } from '../../../lib/portalProfile.js';
import { fetchPortalBanners, setBannerClosed, verifyBannerState } from '../../../lib/portalBanners.js';
import { EMPTY_BANNERS as EMPTY, PortalBannerContext as Context } from '../../../lib/portalBannerContext.js';

export default function PortalBannersProvider({ children, client = supabase }) {
  const profile = usePortalProfile();
  const id = profile?.id; const role = profile?.role; const institute = profile?.assigned_institute;
  const scope = `${id || ''}:${role || ''}:${institute || ''}`;
  const eligible = Boolean(id && role && institute && role !== 'checkit_admin' && institute !== 'rvbd290f');
  const [snapshot, setSnapshot] = useState({ scope: '', ...EMPTY });
  const actions = useRef(null);
  useEffect(() => {
    if (!eligible) { actions.current = null; return; }
    const control = { alive: true, request: 0, pending: false, reading: false, refreshAfterRead: false };
    let schedule; let authTimer;
    setSnapshot({ scope, ...EMPTY, loading: true });
    const apply = data => {
      const verified = verifyBannerState(data, id, institute);
      if (!control.alive) return;
      setSnapshot({ scope, ...EMPTY, active: verified.active, closed: verified.closed });
      window.clearTimeout(schedule);
      if (verified.next_change_at) {
        const delay = Math.max(100, Date.parse(verified.next_change_at) - Date.parse(verified.server_now) + 20);
        schedule = window.setTimeout(() => void refresh(), Math.min(delay, 2147483647));
      }
    };
    const refresh = async () => {
      if (!control.alive || control.pending || control.reading) return;
      control.reading = true; control.refreshAfterRead = false; const request = ++control.request;
      try { const data = await fetchPortalBanners(client); if (control.alive && request === control.request) apply(data); }
      catch { if (control.alive && request === control.request) setSnapshot({ scope, ...EMPTY, error: 'Announcements are unavailable. Try again later.' }); }
      finally { control.reading = false; if (control.alive && control.refreshAfterRead && !control.pending) void refresh(); }
    };
    const mutate = async (banner, closed) => {
      if (!control.alive || control.pending) return;
      control.pending = true; ++control.request;
      setSnapshot(current => ({ ...current, busy: true, error: '' }));
      let failed = false;
      try { const data = await setBannerClosed(client, banner, closed); if (control.alive) apply(data); }
      catch (failure) { failed = true; if (control.alive) setSnapshot(current => ({ ...current, busy: false, error: failure.code === 'RECORD_CHANGED' ? 'This announcement changed. Try again after it reloads.' : 'This change could not be confirmed. Try again.' })); }
      finally { control.pending = false; if (control.alive) setSnapshot(current => ({ ...current, busy: false })); if (failed && control.alive) { control.refreshAfterRead = true; void refresh(); } }
    };
    actions.current = { dismiss: banner => mutate(banner, true), restore: banner => mutate(banner, false) };
    void refresh();
    const poll = window.setInterval(() => { if (document.visibilityState !== 'hidden') void refresh(); }, 60000);
    const listener = client.auth?.onAuthStateChange?.((event, session) => {
      if (event === 'SIGNED_OUT' || session?.user?.id && session.user.id !== id) {
        control.alive = false; actions.current = null; setSnapshot({ scope, ...EMPTY });
      } else if (event === 'SIGNED_IN') { window.clearTimeout(authTimer); authTimer = window.setTimeout(() => void refresh(), 0); }
    });
    return () => { control.alive = false; actions.current = null; window.clearInterval(poll); window.clearTimeout(schedule); window.clearTimeout(authTimer); listener?.data?.subscription?.unsubscribe(); };
  }, [client, eligible, id, institute, scope]);
  const value = eligible && snapshot.scope === scope ? snapshot : { ...EMPTY, loading: eligible };
  return <Context.Provider value={{ ...value, dismiss: banner => actions.current?.dismiss(banner), restore: banner => actions.current?.restore(banner) }}>{children}</Context.Provider>;
}
