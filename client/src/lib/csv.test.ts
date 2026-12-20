import { expect, it } from 'vitest';
import { quoteCsvCell, formatCsvHeader } from './csv';

it.each(['=1+1', '+1+1', '-1+1', '@SUM(1)', '  =1+1', '\t=1+1', '\r=1+1', '\n=1+1', '\0=1+1'])('exports spreadsheet-like text literally: %j', value => {
  expect(quoteCsvCell(value)).toBe('"\'' + value + '"');
});
it('preserves ordinary labels, counts, dates and currency and escapes CSV boundaries', () => {
  expect(quoteCsvCell('Paquete verano')).toBe('"Paquete verano"');
  expect(quoteCsvCell('12')).toBe('"12"');
  expect(quoteCsvCell('2026-12-20')).toBe('"2026-12-20"');
  expect(quoteCsvCell('$ -20,00')).toBe('"$ -20,00"');
  expect(quoteCsvCell('A, "B"\nC')).toBe('"A, ""B""\nC"');
});
it('keeps existing plain headers while protecting special or spreadsheet-like headers', () => {
  const headers = ['Alojadas / realizadas', 'Reservadas por venir', '% Ocupación'];
  expect(headers.map(formatCsvHeader).join(',')).toBe('Alojadas / realizadas,Reservadas por venir,% Ocupación');
  expect(formatCsvHeader('=1+1')).toBe('"\'=1+1"');
  expect(formatCsvHeader('A, "B"')).toBe('"A, ""B"""');
});
