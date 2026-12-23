import React from 'react';
import BannerCard from './BannerCard.jsx';
import { usePortalBanners } from '../../../lib/portalBannerContext.js';
import styles from './Banners.module.css';
export default function CustomerBanner() {
  const { active, loading, busy, error, dismiss } = usePortalBanners();
  if (!active) return null;
  return <div className={styles.sidebarBanner} data-page-loading={loading}>
    <BannerCard banner={active} busy={busy} onClose={() => void dismiss(active)} />
    {error && <p className={styles.error} role="alert">{error}</p>}
  </div>;
}
