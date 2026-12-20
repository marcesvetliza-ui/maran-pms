/** CSV quoting alone does not prevent spreadsheets from evaluating formulas.
 * Treat formula-like text and leading control characters as literal data. */
function formatCsvCell(value: string, alwaysQuote: boolean): string {
  const text = String(value);
  const significant = text.replace(/^[\s\u0000-\u001f]+/u, '');
  const risky = /^[=+@-]/.test(significant) || /^[\u0000-\u001f]/.test(text);
  const literal = risky ? "'" + text : text;
  return alwaysQuote || risky || /[",\r\n]/.test(literal) ? '"' + literal.replace(/"/g, '""') + '"' : literal;
}
export const quoteCsvCell = (value: string): string => formatCsvCell(value, true);
/** Keep ordinary historical headers byte-for-byte compatible. */
export const formatCsvHeader = (value: string): string => formatCsvCell(value, false);
