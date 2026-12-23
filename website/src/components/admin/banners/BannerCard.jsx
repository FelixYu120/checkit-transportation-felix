import React from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, X } from 'lucide-react';
import { safeBannerUrl } from '../../../lib/portalBanners.js';
import styles from './Banners.module.css';

export default function BannerCard({ banner, preview = false, busy = false, onClose }) {
  const url = banner.button_type === 'none' ? null : safeBannerUrl(banner.button_url);
  const button = <>{banner.button_label || 'Button label'}<ExternalLink size={14} aria-hidden="true" /></>;
  return <article className={styles.bannerCard} aria-label={preview ? 'Banner preview' : banner.title}>
    <div className={styles.cardTop}>
      {banner.tag ? <span className={styles.tag}>{banner.tag}</span> : <span />}
      {banner.dismissible && (preview ? <X size={16} aria-hidden="true" /> : <button type="button" className={styles.iconButton} aria-label={`Close announcement: ${banner.title}`} onClick={onClose} disabled={busy}><X size={16} aria-hidden="true" /></button>)}
    </div>
    <h3>{banner.title || 'Banner title'}</h3><p>{banner.body || 'Your message will appear here.'}</p>
    {banner.button_type !== 'none' && (preview ? <span className={styles.cardButton}>{button}</span> : url && (url.startsWith('/') ? <Link className={styles.cardButton} to={url}>{button}</Link> : <a className={styles.cardButton} href={url} target="_blank" rel="noopener noreferrer">{button}</a>))}
  </article>;
}
