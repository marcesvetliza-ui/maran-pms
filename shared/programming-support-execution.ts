import {z} from 'zod';
import {providerFailureSchema} from './programming-support-provider';

export const researchClosureLabels={
  tool_limit:'Se cerraron las lecturas por el límite de consultas de código.',
  turn_reserve:'Se cerraron las lecturas para reservar turnos para el informe y su revisión.',
  token_reserve:'Se cerraron las lecturas para reservar tokens para el informe y su revisión.',
} as const;
export type ResearchClosure=keyof typeof researchClosureLabels;
export const validationCodeLabels={
  clarification_required:'El informe pidió información operativa mediante un formato de diagnóstico.',
  implementation_evidence_required:'Faltó una cita de implementación para respaldar la certeza declarada.',
  unread_citation:'Una cita incluyó líneas que no habían sido leídas.',
  recommendation:'La recomendación no cumplió los requisitos de evidencia.',
} as const;
export const clarificationCodeLabels={
  needed_operational_fact:'La pregunta requiere un dato operativo indispensable.',
  already_provided:'La pregunta repetía información ya aportada.',
  code_or_reading_gap:'La pregunta trasladaba al usuario una falta de lectura de código.',
  not_necessary:'La precisión solicitada no era indispensable para continuar.',
} as const;
const researchClosureSchema=z.enum(['tool_limit','turn_reserve','token_reserve']);
export const executionReasonLabels = {
  correction_reserve:'No alcanzó el presupuesto reservado para revisar, corregir y volver a revisar el diagnóstico.',
  correction_budget:'No alcanzó el presupuesto para completar la corrección y una nueva revisión.',
  draft_budget:'No alcanzó el presupuesto para completar la redacción.',
  correction_rounds:'Se alcanzó el límite de rondas antes de completar la revisión.',
  investigation_tokens:'Se alcanzó el límite de tokens de la investigación.',
  investigation_rounds:'Se alcanzó el límite de rondas de investigación.',
  diagnosis_length:'La respuesta alcanzó el límite de longitud.',
  audit_budget:'No alcanzó el presupuesto para la revisión independiente.',
} as const;
export const auditReasonLabels={
  semantic_rejected:'La revisión rechazó la coherencia del diagnóstico.',
  output_limit:'La respuesta del auditor alcanzó el límite de longitud.',
  refusal:'El proveedor devolvió una negativa en la revisión.',
  invalid_json:'La respuesta del auditor no se pudo interpretar como JSON.',
  invalid_schema:'La respuesta del auditor no cumplió el formato requerido.',
  inconsistent_verdict:'El veredicto del auditor contradice sus observaciones.',
  quote_mismatch:'La cita del auditor no coincide con el fragmento revisado.',
  invalid_reference:'El auditor señaló una referencia inexistente del diagnóstico.',
  incomplete_checks:'El auditor no completó todas las comprobaciones requeridas.',
  invalid_check_reference:'Una comprobación del auditor no coincide con el campo o el código citado.',
  inconsistent_checks:'El veredicto ignora una comprobación rechazada.',
} as const;
const auditReasonSchema=z.enum(Object.keys(auditReasonLabels) as [keyof typeof auditReasonLabels,...(keyof typeof auditReasonLabels)[]]);
const auditSchemaIssue=z.object({
  path:z.string().regex(/^(approved|issues|checks)(\.item)?(\.(field|quote|statementId|problem|correction|topic|supported|reason|counterexample|evidenceIndex|codeQuote))?$/),
  code:z.enum(['too_small','too_big','invalid_type','invalid_value','invalid_enum_value','unrecognized_keys']),
});
export function safeAuditReason(value:unknown){const parsed=auditReasonSchema.safeParse(value);return parsed.success?parsed.data:undefined;}
export function safeAuditSchemaIssues(value:unknown){
  if(!Array.isArray(value))return undefined;
  return value.slice(0,4).flatMap(issue=>{const parsed=auditSchemaIssue.safeParse(issue);return parsed.success?[parsed.data]:[];});
}
const count=z.number().finite().int().min(0).max(1e9);
const optionalCount=count.optional().catch(undefined);
export const executionStageSchema=z.object({
  stage:z.enum(['clarification','orientation','research','draft','validation','audit','correction','reaudit','finalize']),
  outcome:z.enum(['completed','approved','rejected','invalid','blocked','failed']),
  tokens:count,totalTokens:count,elapsedMs:count,
  estimatedTokens:optionalCount,reservedTokens:optionalCount,availableTokens:optionalCount,issueCount:optionalCount,
  reason:z.enum(['schema','provenance','claim','attribution','consistency','budget']).optional().catch(undefined),
  validationCode:z.enum(['clarification_required','implementation_evidence_required','unread_citation','recommendation']).optional().catch(undefined),
  clarificationCode:z.enum(['needed_operational_fact','already_provided','code_or_reading_gap','not_necessary']).optional().catch(undefined),
});
const failureCodes=['api_auth','api_quota','api_rate_limit','api_model_access','api_request','api_unavailable','timeout','connection','diagnosis_coherence','diagnosis_audit','report_format','investigation_tokens','investigation_rounds','diagnosis_length','investigation_limit','evidence_validation','diagnosis_failed','codex_budget','codex_native_tool','codex_protocol','codex_provenance','codex_review_protocol','codex_turn_failed','codex_configuration_changed','codex_not_enabled','codex_clarification_rejected'] as const;
const executionSchema=z.object({
  revision:z.string().regex(/^[a-f0-9]{40}$/),finishedAt:z.string().datetime(),
  outcome:z.enum(['complete','incomplete','failed','clarification']),
  partialReason:z.enum(Object.keys(executionReasonLabels) as [keyof typeof executionReasonLabels,...(keyof typeof executionReasonLabels)[]]).optional().catch(undefined),
  failureCode:z.enum(failureCodes).optional().catch(undefined),
  providerFailure:providerFailureSchema.optional().catch(undefined),
  auditReason:auditReasonSchema.optional().catch(undefined),
  auditSchemaIssues:z.array(auditSchemaIssue).max(4).optional().catch(undefined),
  usageIncomplete:z.boolean().optional().catch(undefined),
  tokens:optionalCount,calls:optionalCount,semanticAudits:optionalCount,elapsedMs:optionalCount,
  researchClosure:researchClosureSchema.optional().catch(undefined),
  stages:z.array(executionStageSchema).max(100),
});
export type SupportExecution=z.infer<typeof executionSchema>;
/** Allowlisted metadata only. Never persist provider messages, prompts or source. */
export function safeSupportExecution(value:unknown):SupportExecution|undefined {
  if(!value || typeof value!=='object')return undefined;
  const input=value as Record<string,unknown>;
  const stages=Array.isArray(input.stages)?input.stages.slice(0,100).flatMap(stage=>{
    const parsed=executionStageSchema.safeParse(stage);return parsed.success?[parsed.data]:[];
  }):[];
  const parsed=executionSchema.safeParse({...input,stages,auditSchemaIssues:safeAuditSchemaIssues(input.auditSchemaIssues)});
  return parsed.success?parsed.data:undefined;
}

export const executionStageLabels:Record<SupportExecution['stages'][number]['stage'],string>={
  clarification:'Aclaración',orientation:'Orientación',research:'Investigación',draft:'Redacción',validation:'Validación de evidencia',audit:'Revisión independiente',correction:'Corrección',reaudit:'Nueva revisión',finalize:'Finalización',
};
export const executionOutcomeLabels:Record<SupportExecution['stages'][number]['outcome'],string>={
  completed:'Completada',approved:'Aprobada',rejected:'Rechazada',invalid:'Inválida',blocked:'Detenida por un límite',failed:'Fallida',
};
