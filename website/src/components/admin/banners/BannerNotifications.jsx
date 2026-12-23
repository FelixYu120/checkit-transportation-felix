import React, { useEffect, useRef, useState } from 'react';
import { Bell, X } from 'lucide-react';
import BannerHistory from './BannerHistory.jsx';
import { usePortalBanners } from '../../../lib/portalBannerContext.js';
import styles from './Banners.module.css';
export default function BannerNotifications() {
  const [open, setOpen] = useState(false); const root = useRef(null); const button = useRef(null);
  const { loading } = usePortalBanners();
  useEffect(() => {
    if (!open) return;
    const outside = event => { if (!root.current?.contains(event.target)) setOpen(false); };
    const escape = event => { if (event.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    document.addEventListener('pointerdown', outside);document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside);document.removeEventListener('keydown', escape); };
  }, [open]);
  return <div className={styles.bellRoot} ref={root} data-page-loading={loading}>
    <button type="button" ref={button} className={styles.bellTrigger} aria-label="Notifications" aria-expanded={open} onClick={() => setOpen(value => !value)}><Bell size={20} aria-hidden="true" /></button>
    {open && <section className={styles.bellPanel} aria-label="Notifications"><header><h2>Notifications</h2><button type="button" className={styles.iconButton} aria-label="Close notifications" onClick={() => { setOpen(false);button.current?.focus(); }}><X size={18} /></button></header><BannerHistory empty /></section>}
  </div>;
}
