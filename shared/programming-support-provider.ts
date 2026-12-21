import {z} from 'zod';

export const providerFailureReasonLabels={
 output_limit:'La respuesta del proveedor alcanzó el límite de salida antes de completarse.',
 content_filter:'El proveedor interrumpió la respuesta mediante su filtro de contenido.',
 incomplete:'El proveedor devolvió una respuesta incompleta sin un motivo reconocido.',
 response_failed:'El proveedor informó que la respuesta falló.',
 invalid_status:'La respuesta del proveedor no tenía un estado final válido.',
 refusal:'El proveedor devolvió una negativa en lugar de la respuesta solicitada.',
 empty_output:'La respuesta del proveedor no contenía texto utilizable.',
 output_too_long:'El texto recibido excedió la longitud permitida.',
 missing_usage:'La respuesta recibida no incluía el consumo de tokens.',
 invalid_usage:'El consumo informado no cumplía las validaciones requeridas.',
 missing_model:'La respuesta recibida no incluía un identificador de modelo válido.',
 malformed_response:'La respuesta recibida no tenía la estructura requerida.',
 native_tool:'La respuesta solicitó una herramienta nativa no permitida.',
} as const;
const count=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const usageSchema=z.object({input:count,output:count,cachedInput:count}).refine(u=>u.cachedInput<=u.input);
export function safeProviderUsage(value:unknown){const parsed=usageSchema.safeParse(value);return parsed.success?parsed.data:undefined;}
export const providerFailureSchema=z.object({
 reason:z.enum(Object.keys(providerFailureReasonLabels) as [keyof typeof providerFailureReasonLabels,...(keyof typeof providerFailureReasonLabels)[]]),
 status:z.enum(['completed','incomplete','failed','in_progress','queued','cancelled']).optional().catch(undefined),
 incompleteReason:z.enum(['max_output_tokens','content_filter']).optional().catch(undefined),
 model:z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]{0,119}$/).optional().catch(undefined),
 usage:usageSchema.optional().catch(undefined),
});
export type ProviderFailure=z.infer<typeof providerFailureSchema>;
/** No response text, refusal wording, source, IDs, messages or provider errors. */
export function safeProviderFailure(value:unknown){const parsed=providerFailureSchema.safeParse(value);return parsed.success?parsed.data:undefined;}
