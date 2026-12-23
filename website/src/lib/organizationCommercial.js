// Commercial records are manually maintained by System Admins.
export const COMMERCIAL_SECTIONS = [
  { title: 'Billing', fields: [
    ['billing_status', 'Billing status', ['Not recorded', 'Trial', 'Current', 'Past due', 'Paused', 'Closed']],
    ['billing_email', 'Billing email', 'email', 254],
    ['currency', 'Currency code', 'text', 3],
    ['amount', 'Amount per billing cycle', 'number'],
    ['billing_cycle', 'Billing cycle', ['Not recorded', 'Monthly', 'Quarterly', 'Annually', 'One-time', 'Custom']],
    ['next_invoice_date', 'Next invoice date', 'date'],
    ['payment_terms', 'Payment terms', 'text', 200],
    ['billing_notes', 'Billing notes', 'textarea', 2000],
  ]},
  { title: 'Contract', fields: [
    ['contract_status', 'Contract status', ['Not recorded', 'Draft', 'Sent', 'Signed', 'Expired', 'Terminated']],
    ['contract_reference', 'Contract reference', 'text', 150],
    ['start_date', 'Contract start date', 'date'],
    ['end_date', 'Contract end date', 'date'],
    ['renewal_date', 'Renewal date', 'date'],
    ['auto_renewal', 'Automatic renewal', ['Not recorded', 'Yes', 'No']],
    ['renewal_terms', 'Renewal and notice terms', 'text', 500],
    ['contract_notes', 'Contract notes', 'textarea', 2000],
  ]},
];
const fields = COMMERCIAL_SECTIONS.flatMap(section => section.fields);
export function normalizeCommercialDetails(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !fields.some(field => field[0] === key))) throw new Error('Check the billing and contract details.');
  const result = {};
  for (const [key, label, type, limit] of fields) {
    if (input[key] !== undefined && typeof input[key] !== 'string') throw new Error(`Check ${label.toLowerCase()}.`);
    let value = (input[key] || '').trim();
    if (key === 'currency') value = value.toUpperCase();
    if (key === 'billing_email') value = value.toLowerCase();
    if (!value) continue;
    if (Array.isArray(type) && !type.slice(1).includes(value)
      || limit && value.length > limit
      || type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
      || type === 'number' && !/^(0|[1-9]\d{0,9})(\.\d{1,2})?$/.test(value)
      || key === 'currency' && !/^[A-Z]{3}$/.test(value)
      || type === 'date' && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value || value < '0001-01-01')) throw new Error(`Check ${label.toLowerCase()}.`);
    result[key] = value;
  }
  if (result.amount && !result.currency) throw new Error('Enter a currency code for the billing amount.');
  if (result.start_date && result.end_date && result.end_date < result.start_date) throw new Error('Contract end date must follow its start date.');
  return result;
}
export function commercialDetailsMatch(left, right) {
  return fields.every(([key]) => left[key] === right[key]);
}
