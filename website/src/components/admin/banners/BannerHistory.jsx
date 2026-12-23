import React from 'react';
import { usePortalBanners } from '../../../lib/portalBannerContext.js';
import styles from './Banners.module.css';
export default function BannerHistory({ empty = false }) {
  const { closed, busy, error, restore } = usePortalBanners();
  if (!closed.length && !error && !empty) return null;
  return <section className={styles.history} aria-label="Closed banners"><h3>Closed banners</h3>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {!closed.length && !error && <p className={styles.muted}>Closed banners will appear here.</p>}
    <ul>{closed.map(banner => <li key={banner.id}><div>{banner.tag && <span className={styles.tag}>{banner.tag}</span>}<strong>{banner.title}</strong><p>{banner.body}</p></div><button type="button" disabled={busy} onClick={() => void restore(banner)} aria-label={`Bring back ${banner.title}`}>Bring back</button></li>)}</ul>
  </section>;
}
