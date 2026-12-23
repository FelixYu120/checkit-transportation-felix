import { createContext, useContext } from 'react';
export const EMPTY_BANNERS = { active: null, closed: [], loading: false, busy: false, error: '' };
export const PortalBannerContext = createContext({ ...EMPTY_BANNERS, dismiss: async () => {}, restore: async () => {} });
export const usePortalBanners = () => useContext(PortalBannerContext);
