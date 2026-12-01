export async function fetchPaginatedRows(buildQuery, cap = 100000) {
    const rows = [];
    while (rows.length < cap) {
        const { data, error } = await buildQuery().range(rows.length, Math.min(rows.length + 999, cap - 1));
        if (error) throw error;
        if (!data?.length) return rows;
        rows.push(...data);
    }
    // A server can return fewer rows than requested. Only an empty page proves
    // completion; probe beyond the deliberate memory limit instead of truncating.
    const { data, error } = await buildQuery().range(rows.length, rows.length);
    if (error) throw error;
    if (data?.length) throw new Error('This range contains too many observations. Select a shorter date range.');
    return rows;
}
