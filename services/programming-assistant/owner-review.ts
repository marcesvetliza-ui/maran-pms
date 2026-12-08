import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import type { SupportTicket } from '../../shared/programming-support';
import { supportReportText } from '../../shared/support-report-presentation';

/** One durable review request per case, updated without sending another email.
 * The recipient is server configuration, never a model or browser argument. */
export async function recordOwnerReview(db: Pick<pg.PoolClient, 'query'>, ticket: SupportTicket, installation: string) {
  if (!ticket.humanReviewReason) return;
  const report = ticket.reportStale ? null : ticket.report;
  const failed = ticket.humanReviewReason === 'assistant_failed';
  const state = failed ? 'La respuesta no pudo completarse; hace falta atención humana.'
    : report?.certainty === 'sustentado_en_codigo' ? 'Informe sustentado en código; no se probó ni modificó el hotel.'
    : 'Hipótesis: la causa del incidente sigue sin confirmar.';
  const body = [
    `Instalación: ${installation}`,
    `Caso: ${supportReportText(ticket.title).slice(0, 100)}`,
    `Problema: ${supportReportText(report?.summary || ticket.actual).slice(0, 700)}`,
    state,
    failed ? 'Qué revisar: abrir la conversación y el detalle de ejecución. Se conserva la consulta para continuar con soporte humano.'
      : `Qué revisar: ${supportReportText(report?.proposal || 'Verificar el caso antes de proponer un cambio.').slice(0, 900)}`,
    ...(report?.proposedTests?.length ? [`Pruebas propuestas (sin ejecutar): ${report.proposedTests.map(supportReportText).join('; ').slice(0, 600)}`] : []),
    'El asistente sólo responde y guía. Cualquier corrección la evalúa y realiza una persona; revisar o aprobar la propuesta no aplica cambios.',
  ].join('\n\n');
  await db.query(
    `INSERT INTO support_alerts(id,event_key,kind,title,body,case_id)
     VALUES($1,$2,'owner_review',$3,$4,$5)
     ON CONFLICT(event_key) DO UPDATE SET title=EXCLUDED.title,body=EXCLUDED.body,
     delivery=CASE WHEN support_alerts.delivery='obsolete' AND support_alerts.attempts=0 THEN 'pending' ELSE support_alerts.delivery END`,
    [randomUUID(), `case-review/${ticket.id}`, failed ? 'Consulta que necesita atención humana' : 'Caso de soporte pendiente de tu revisión', body, ticket.id],
  );
}
