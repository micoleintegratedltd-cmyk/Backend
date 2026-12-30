// One CSV cell. Text that a spreadsheet could read as a formula is prefixed with an apostrophe.
export const csvCell = (value: string | number | null): string => {
  if (value === null) return '';
  if (typeof value === 'number') return String(value);
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

// A header and rows as CSV text.
export const csv = (header: string[], rows: (string | number | null)[][]): string =>
  [header.join(','), ...rows.map((row) => row.map(csvCell).join(','))].join('\n') + '\n';
