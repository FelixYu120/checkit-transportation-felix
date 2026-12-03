import React from 'react';
import styles from './LoadingIndicator.module.css';

export default function LoadingIndicator({ label = 'Loading metrics', size = 18 }) {
  return <span className={styles.indicator} data-dashboard-loading="true" role="status" aria-label={label} style={{'--loading-size':`${size}px`}}>
    <span className={styles.spinner} aria-hidden="true" />
  </span>;
}
