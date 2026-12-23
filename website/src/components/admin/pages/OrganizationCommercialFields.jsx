import React from 'react';
import { COMMERCIAL_SECTIONS } from '../../../lib/organizationCommercial.js';
import styles from './InstitutesPage.module.css';

export default function OrganizationCommercialFields({ value, onChange, disabled }) {
  const update = (key, next) => onChange(current => ({ ...current, [key]: next }));
  return COMMERCIAL_SECTIONS.map(section => <section key={section.title} className={styles.detailsSection} aria-label={section.title}>
    <h3>{section.title}</h3>
    <div className={styles.contactGrid}>{section.fields.map(([key, label, type, limit]) => <label key={key} className={styles.formField}>
      {label}
      {Array.isArray(type) ? <select value={value[key] || ''} onChange={event => update(key, event.target.value)} disabled={disabled}>
        {type.map((option, index) => <option key={option} value={index ? option : ''}>{option}</option>)}
      </select> : type === 'textarea' ? <textarea value={value[key] || ''} onChange={event => update(key, event.target.value)} maxLength={limit} disabled={disabled} />
        : <input type={type} value={value[key] || ''} onChange={event => update(key, event.target.value)} maxLength={limit} min={type === 'number' ? '0' : type === 'date' ? '0001-01-01' : undefined} max={type === 'number' ? '9999999999.99' : type === 'date' ? '9999-12-31' : undefined} step={type === 'number' ? '0.01' : undefined} placeholder={key === 'currency' ? 'e.g. USD' : 'Not recorded'} disabled={disabled} />}
    </label>)}</div>
  </section>);
}
