/** CSV quoting alone does not prevent spreadsheets from evaluating formulas.
 * Treat formula-like text and leading control characters as literal data. */
export function quoteCsvCell(value: string): string {
  const text = String(value);
  const significant = text.replace(/^[\s\u0000-\u001f]+/u, '');
  const literal = /^[=+@-]/.test(significant) || /^[\u0000-\u001f]/.test(text) ? "'" + text : text;
  return '"' + literal.replace(/"/g, '""') + '"';
}
