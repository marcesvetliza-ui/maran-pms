import { createHash } from 'node:crypto';

/** Pure dependency for tools that must never import a CLI entry point. */
export const schemaDigest = (schema: string) => createHash('sha256').update(schema).digest('hex');
