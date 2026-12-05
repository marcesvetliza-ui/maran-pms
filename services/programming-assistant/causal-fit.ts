import { z } from 'zod';
import type { SupportDiagnosis, SupportTicket } from '../../shared/programming-support';
import { investigationCase } from './context';

export const causalFitSchema = z.object({
  coversReportedBehavior: z.boolean(),
  checks: z.array(z.object({
    reportedFact: z.string().trim().min(1).max(240),
    prediction: z.string().trim().min(1).max(300),
    assessment: z.enum(['compatible', 'unverified', 'contradicted', 'unexplained']),
  }).strict()).min(1).max(6),
}).strict();
export type CausalFit = z.infer<typeof causalFitSchema>;

export const causalFitOutputSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    coversReportedBehavior: { type: 'boolean' },
    checks: {
      type: 'array', minItems: 1, maxItems: 6,
      items: {
        type: 'object', additionalProperties: false,
        properties: {
          reportedFact: { type: 'string', minLength: 1, maxLength: 240 },
          prediction: { type: 'string', minLength: 1, maxLength: 300 },
          assessment: { type: 'string', enum: ['compatible', 'unverified', 'contradicted', 'unexplained'] },
        },
        required: ['reportedFact', 'prediction', 'assessment'],
      },
    },
  },
  required: ['coversReportedBehavior', 'checks'],
};

export const causalInvestigationInstruction = 'Antes de elegir una explicación, contrastala con todos los hechos observados relevantes, incluidos resultados distintos entre recorridos. Preguntate qué debería verse si la causa fuera cierta. Revisá las ramas comparadas y sus condiciones; no reemplaces el síntoma por otro parecido. Si falta un dato operativo decisivo, mantené ese límite y verificá sólo lo indispensable.';
export const causalReviewInstruction = `Completá causalFit dentro de esta misma revisión, incluso cuando la certeza sea hipotesis. En hasta seis checks breves, reportedFact debe ser una cita literal contigua de case.actual, steps, mensajes humanos, ajustes humanos o visualContext; no del informe del asistente ni del resultado esperado. prediction debe explicar qué debería observarse si la causa propuesta fuera cierta. Contrastá cada predicción con los hechos y las condiciones del código leído, no sólo con palabras coincidentes.
compatible: respeta el hecho y su alcance. unverified: falta un dato operativo y el informe mantiene una hipótesis acotada sin recomendar reparar una causa no demostrada. contradicted: la predicción contradice un hecho aportado. unexplained: se omite un resultado material o se sustituye por otro síntoma. coversReportedBehavior indica si se consideraron todos los hechos materiales, priorizando la última corrección humana. Una etiqueta de hipótesis o una limitación no neutraliza una contradicción. Rechazá contradicted, unexplained o cobertura incompleta. No exijas registros reales para explicar el código ni una causa alternativa cuando el informe declara honestamente lo que falta confirmar.`;

const normalized = (text: string) => text.normalize('NFC').replace(/\s+/gu, ' ').trim();

/** Verify observation ownership only. Interpreting the case still needs review. */
export function validCausalFitFacts(fit: CausalFit, ticket: SupportTicket) {
  const input = investigationCase(ticket);
  const facts = [input.actual, input.steps, input.visualContext,
    ...(input.messages || []).filter(message => message.author === 'user').map(message => message.text),
    ...input.reviewFeedback.map(feedback => feedback.comment),
  ].filter((text): text is string => typeof text === 'string' && !!text.trim());
  if (!facts.length && input.title?.trim()) facts.push(input.title);
  const sources = facts.map(normalized);
  return fit.checks.every(check => {
    const quote = normalized(check.reportedFact);
    return !!quote && sources.some(text => text.includes(quote));
  });
}

/** A flat model approval cannot override its own material causal objections. */
export function causalFitIssues(fit: CausalFit, report: SupportDiagnosis): string[] {
  const issues: string[] = [];
  if (!fit.coversReportedBehavior)
    issues.push('La explicación no considera todos los hechos materiales del caso. Contrastá la hipótesis con los resultados reportados y acotá lo que todavía no explica.');
  for (const check of fit.checks) {
    if (check.assessment === 'contradicted' || check.assessment === 'unexplained')
      issues.push(`La hipótesis no explica el hecho aportado ${JSON.stringify(check.reportedFact)}. Predicción a contrastar: ${check.prediction} Corregí o descartá esa explicación sin sustituir el síntoma.`);
    else if (check.assessment === 'unverified' && (report.certainty !== 'hipotesis' || report.recommendedAction === 'code_change'))
      issues.push('Una condición operativa sin confirmar requiere una hipótesis acotada y una verificación; no demuestra la causa ni autoriza recomendar su reparación.');
  }
  return [...new Set(issues)].slice(0, 4).map(issue => issue.slice(0, 700));
}
