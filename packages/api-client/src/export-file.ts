export type ExportFormat = 'csv' | 'json';
export type ExportFile = { name: string; mimeType: string; content: string };

export function csvCell(value: string | number | null) {
  if (value === null) return '';
  if (typeof value === 'number') return String(value);
  // Quoting alone does not protect formula-like notes in spreadsheets.
  const text = /^[\s\p{Cf}]*[=+@\-＝＋＠－]/u.test(value) ? "'" + value : value;
  return '"' + text.replaceAll('"', '""') + '"';
}
