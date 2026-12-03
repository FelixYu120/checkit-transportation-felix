import React, { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import LoadingIndicator from '../controls/LoadingIndicator.jsx';
import styles from './DashboardLoadingBoundary.module.css';

// Keep every panel mounted so its requests run concurrently, revealing the page
// only after all report/data loading markers have settled (including errors).
export default function DashboardLoadingBoundary({ children }) {
  const content = useRef(null);
  const [pending, setPending] = useState(true);
  useLayoutEffect(() => {
    const element = content.current;
    const update = () => setPending(Boolean(element.querySelector('[data-report-loading="true"], [data-dashboard-loading="true"], [aria-busy="true"]')));
    const observer = new window.MutationObserver(() => flushSync(update));
    observer.observe(element, { subtree:true, childList:true, attributes:true, attributeFilter:['data-report-loading','data-dashboard-loading','aria-busy'] });
    update();
    return () => observer.disconnect();
  }, []);
  return <div className={styles.page} aria-busy={pending}>
    {pending && <div className={styles.loading}><LoadingIndicator size={32} label="Loading dashboard" /></div>}
    <div ref={content} className={pending ? styles.pending : undefined} aria-hidden={pending || undefined} inert={pending || undefined}>{children}</div>
  </div>;
}
