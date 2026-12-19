import { db } from './db';
import { sql } from 'drizzle-orm';

export type PropertyDocumentBranding = {
  name: string; address: string; contact: string; legal: string; bank: string; color: string;
};
/** Resolve only settings owned by the connected property; never a legacy hotel fallback. */
export function propertyDocumentBranding(values: Record<string, string>, fallback: string): PropertyDocumentBranding {
  const value = (key: string) => String(values[key] || '').trim();
  return {
    name: value('hotel_name') || fallback,
    address: value('hotel_address'),
    contact: ['hotel_phone', 'hotel_email', 'hotel_website'].map(value).filter(Boolean).join(' · '),
    legal: [value('hotel_legal_name'), value('hotel_cuit') && 'CUIT ' + value('hotel_cuit')].filter(Boolean).join(' · '),
    bank: value('hotel_bank_details'),
    color: /^#[0-9a-f]{6}$/i.test(value('hotel_document_color')) ? value('hotel_document_color') : '#155e63',
  };
}
export async function readPropertyDocumentBranding(fallback: string) {
  const rows = (await db.execute(sql`SELECT key, value FROM system_settings WHERE key LIKE 'hotel_%'`)).rows as {key: string; value: string}[];
  return propertyDocumentBranding(Object.fromEntries(rows.map(row => [row.key, row.value])), fallback);
}
