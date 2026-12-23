import React, { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import LoadingIndicator from '../controls/LoadingIndicator.jsx';
import styles from './DashboardLoadingBoundary.module.css';

// Keep requests and map measurement running underneath the page loader.
export default function DashboardLoadingBoundary({ children, fullPage = false, pageKey = '', header = null, layoutClassName, headerClassName = '', bodyClassName = '', contentClassName = '' }) {
  const content = useRef(null);
  const headerContent = useRef(null);
  const [pending, setPending] = useState(true);
  const [readyPage, setReadyPage] = useState(null);
  const [entered, setEntered] = useState(false);
  const waiting = fullPage ? readyPage !== pageKey : pending;
  useLayoutEffect(() => {
    const element = content.current;
    let revealed = false;
    const update = () => {
      // Initial page readiness must not hide open dialogs or live data on refresh.
      if (fullPage && revealed) return;
      const selector = '[data-report-loading="true"], [data-dashboard-loading="true"], [data-page-loading="true"]'
        + (fullPage ? '' : ', [aria-busy="true"]');
      const loading = Boolean(element.querySelector(selector)
        || (fullPage && !entered && headerContent.current?.querySelector(selector)));
      if (fullPage) {
        if (!loading) { revealed = true; setReadyPage(pageKey); setEntered(true); }
      } else setPending(loading);
    };
    // Full-page content is already hidden; reveal it with a normal state update.
    const observer = new window.MutationObserver(fullPage ? update : () => flushSync(update));
    const options = { subtree: true, childList: true, attributes: true,
      attributeFilter: ['data-report-loading', 'data-dashboard-loading', 'data-page-loading', 'aria-busy'] };
    observer.observe(element, options);
    if (headerContent.current) observer.observe(headerContent.current, options);
    update();
    return () => observer.disconnect();
  }, [fullPage, pageKey, entered]);
  if (fullPage) {
    const initialVisit = waiting && !entered;
    return <div className={layoutClassName || styles.shell}>
      {header && <div ref={headerContent} className={`${styles.headerSlot} ${headerClassName}${initialVisit ? ` ${styles.pendingShell}` : ''}`} aria-hidden={initialVisit || undefined} inert={initialVisit || undefined}>{header}</div>}
      <div className={`${styles.shellBody} ${bodyClassName}`} aria-busy={waiting}>
        {waiting && <div className={initialVisit ? styles.shellLoading : styles.contentLoading}><LoadingIndicator size={32} label="Loading page" /></div>}
        <div ref={content} className={`${styles.shellContent} ${contentClassName}${waiting ? ` ${styles.pendingShell}` : ''}`} aria-hidden={waiting || undefined} inert={waiting || undefined}>{children}</div>
      </div>
    </div>;
  }
  return <div className={styles.page} aria-busy={waiting}>
    {waiting && <div className={styles.loading}><LoadingIndicator size={32} label="Loading dashboard" /></div>}
    <div ref={content} className={waiting ? styles.pending : undefined} aria-hidden={waiting || undefined} inert={waiting || undefined}>{children}</div>
  </div>;
}
