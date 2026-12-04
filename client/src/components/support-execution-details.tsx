import type {SupportTicket} from '@shared/programming-support';
import {safeSupportExecution,executionReasonLabels,executionStageLabels,executionOutcomeLabels,auditReasonLabels,researchClosureLabels,validationCodeLabels,clarificationCodeLabels} from '@shared/programming-support-execution';
import {formatHotelDateTime} from '@/lib/hotelTime';
import {providerFailureReasonLabels} from '@shared/programming-support-provider';

export function SupportExecutionDetails({ticket}:{ticket:SupportTicket}) {
  const run=safeSupportExecution(ticket.execution);
  return <details className="rounded-lg border p-3 text-sm">
    <summary className="cursor-pointer font-medium">Detalle de ejecución</summary>
    {ticket.investigator&&<>
      <p>Investigador: Codex · modelo solicitado: {ticket.investigator.requestedModel} · turnos: {ticket.investigator.providerTurns}. {ticket.investigator.effectiveModel ? `Modelo informado: ${ticket.investigator.effectiveModel}.` : "El registro no incluye la identificación del modelo efectivo."}</p>
      <p>Tokens de la investigación: entrada {ticket.investigator.inputTokens} · caché {ticket.investigator.cachedInputTokens} · salida {ticket.investigator.outputTokens}.</p>
    </>}
    <p className="mt-2 break-all">Consulta: {ticket.id}</p>
    {!run ? <p className="mt-2 text-muted-foreground">{['queued','investigating'].includes(ticket.status) ? 'La investigación está en curso. El registro se guardará al finalizar.' : ticket.status==='received' ? 'Todavía no se ha registrado una ejecución.' : 'Este intento no tiene un registro de ejecución guardado. Los intentos anteriores a esta mejora no permiten recuperar desde esta pantalla el motivo del corte.'} Abrir este detalle no solicita otra investigación.</p> : <>
      <p className="mt-2 break-all">Revisión del intento: {run.revision}</p>
      <p>Finalizado: {formatHotelDateTime(run.finishedAt)}</p>
      {run.elapsedMs!==undefined&&<p>Duración de la investigación: {(run.elapsedMs/1000).toLocaleString('es-AR',{maximumFractionDigits:1})} s</p>}
      <p className="mt-2">{run.partialReason ? executionReasonLabels[run.partialReason] : run.outcome==='complete' ? ticket.report?.certainty==='hipotesis'?'Informe revisado; la causa sigue sin confirmar.':'Revisión completada.' : run.outcome==='clarification' ? 'Se solicitó una aclaración operativa.' : run.outcome==='failed' ? 'La ejecución falló; no se publicó un diagnóstico validado.' : 'La revisión quedó incompleta; el motivo específico no fue registrado.'}</p>
      {run.researchClosure&&<p className="mt-2">{researchClosureLabels[run.researchClosure]}</p>}
      {(run.partialReason||run.failureCode)&&<p className="break-all text-muted-foreground">Código: {run.partialReason||run.failureCode}</p>}
      {run.providerFailure&&<p className="mt-2">{providerFailureReasonLabels[run.providerFailure.reason]}</p>}
      {run.failureCode==='codex_protocol'&&!run.providerFailure&&<p className="mt-2">Este intento no guardó el motivo específico del fallo de respuesta. El código general no permite determinar qué ocurrió.</p>}
      {run.auditReason&&<p className="mt-2">Motivo de la revisión: {auditReasonLabels[run.auditReason]} ({run.auditReason})</p>}
      {run.failureCode==='diagnosis_audit'&&!run.auditReason&&<p className="mt-2">Este intento no guardó el motivo específico de la revisión inválida. Se necesita la entrada correspondiente del log del servicio; el código general no permite determinar la causa.</p>}
      {!!run.auditSchemaIssues?.length&&<ul className="mt-2 list-disc pl-5">{run.auditSchemaIssues.map((issue,index)=><li key={index}>Campo: {issue.path} · validación: {issue.code}</li>)}</ul>}
      <p className="mt-2">{run.usageIncomplete?'Tokens registrados (parcial)':'Tokens consumidos'}: {run.tokens??'No registrado'} · Consultas de código: {run.calls??'No registrado'} · Revisiones independientes: {run.semanticAudits??'No registrado'}</p>
      {run.usageIncomplete&&<p>El registro de este intento no contiene el consumo completo. Puede haber uso facturable adicional; este registro no demuestra costo cero.</p>}
      <ol className="mt-2 list-decimal space-y-2 pl-5">{run.stages.map((stage,i)=><li key={i}>
        {executionStageLabels[stage.stage]}: {executionOutcomeLabels[stage.outcome]} · tokens acumulados: {stage.totalTokens}
        {stage.reason&&<span> · control: {stage.reason}</span>}
        {stage.clarificationCode&&<span> · aclaración: {clarificationCodeLabels[stage.clarificationCode]}</span>}
        {stage.validationCode&&<span> · validación: {validationCodeLabels[stage.validationCode]}</span>}
        {stage.issueCount!==undefined&&<span> · observaciones: {stage.issueCount}</span>}
        {stage.availableTokens!==undefined&&<span> · disponibles: {stage.availableTokens}</span>}
        {stage.estimatedTokens!==undefined&&<span> · estimación: {stage.estimatedTokens}</span>}
        {stage.reservedTokens!==undefined&&<span> · reserva: {stage.reservedTokens}</span>}
      </li>)}</ol>
      <p className="mt-2 text-muted-foreground">Lectura del registro existente. No inicia otra investigación ni aplica cambios.</p>
    </>}
  </details>;
}
