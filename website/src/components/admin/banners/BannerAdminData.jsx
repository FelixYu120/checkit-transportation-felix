import { useEffect, useState } from 'react';
import { usePortalProfile } from '../../../lib/portalProfile.js';
import { fetchBanners } from '../../../lib/portalBanners.js';
export function useBannerCatalog(client) {
  const profile = usePortalProfile(); const [data, setData] = useState(null); const [loading, setLoading] = useState(true);
  const [error, setError] = useState(''); const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (profile?.role !== 'checkit_admin') return;
    let active = true;
    const load = async () => {
      setLoading(true);setError('');setData(null);
      try { const value=await fetchBanners(client);if(active)setData({...value,received_at:Date.now()}); }
      catch(failure) {if(active)setError(failure.message);}
      finally {if(active)setLoading(false);}
    };
    void load();
    return () => { active = false; };
  }, [client, profile?.id, profile?.role, profile?.assigned_institute, attempt]);
  return { data, setData, loading, error, setError, allowed: profile?.role === 'checkit_admin', reload: () => setAttempt(value => value + 1) };
}
