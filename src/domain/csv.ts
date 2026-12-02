/**
 * RFC 4180 CSV serializer with spreadsheet formula injection protection.
 */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let str = String(value);
  // Prevent CSV formula injection when opened in Excel / Calc
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function toCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const lines = [headers.map(escapeCsvCell).join(",")];
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(","));
  }
  // UTF-8 BOM helps Excel on Windows open Paraguayan Spanish accents cleanly
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
