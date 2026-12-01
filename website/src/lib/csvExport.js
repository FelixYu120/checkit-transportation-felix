export function escapeCsvValue(value) {
    if (value === null || value === undefined) return '';
    let text = String(value);
    // Strings are data, never spreadsheet formulas. Real numeric measurements
    // retain their value, including negative measurements.
    // eslint-disable-next-line no-control-regex -- reject control-prefix bypasses
    if (typeof value === 'string' && /^[\s\u0000-\u001f]*[=+@-]|^[\t\r\n]/u.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
}

export function buildCsv(rows = []) {
    if (!rows.length) return '';
    const headers = Object.keys(rows[0]);
    return [headers.map(escapeCsvValue).join(','), ...rows.map(row => headers.map(key => escapeCsvValue(row[key])).join(','))].join('\r\n');
}
