import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CodeSource } from '../../services/programming-assistant/source';
import { investigateWithCodex } from '../../services/programming-assistant/codex-investigator';
import type { SupportDiagnosis, SupportTicket } from '../../shared/programming-support';
import { causalFitSchema, causalFitIssues, validCausalFitFacts } from '../../services/programming-assistant/causal-fit';
import { causalReviewSchema, causalFeedbackReviewSchema } from '../../services/programming-assistant/codex-protocol';

const version = 'c'.repeat(40);
const options = { apiKey: 'synthetic-no-network', model: 'synthetic-model', maxTokens: 100000, maxTurns: 12 };
const ticket = {
  version, title: 'Un equipo figura en una vista y falta en otra',
  actual: 'El equipo aparece en el listado de este grupo, pero no en su diagrama.',
  expected: 'Encontrarlo también en el diagrama.', messages: [],
} as unknown as SupportTicket;
const step = (action: string, extra: Record<string, unknown> = {}) => ({
  action, path: null, term: null, prefix: null, start: null, end: null, missing: null, report: null, ...extra,
});
const draft: SupportDiagnosis = {
  summary: 'Una posibilidad es que el equipo pertenezca a otro grupo.',
  certainty: 'hipotesis', recommendedAction: 'verification',
  cause: 'El selector de alta puede iniciar en el primer grupo.',
  proposal: 'Comprobar el grupo del equipo.', proposedTests: [], questions: [], dataRepair: '',
  limitations: ['No se consultaron datos del equipo real.'],
  evidence: [{ path: 'client/src/pages/assets.tsx', start: 1, end: 4, explanation: 'Las dos vistas comparten el grupo.' }],
};
const corrected: SupportDiagnosis = {
  ...draft, summary: 'La pertenencia a otro grupo no explica la diferencia entre estas dos vistas.',
  cause: 'Las dos vistas usan los mismos equipos filtrados por grupo; falta comprobar su distribución en el diagrama.',
  proposal: 'Verificar la ubicación del equipo en el diagrama de ese mismo grupo.',
};
const fit = (assessment: string, fact = 'aparece en el listado de este grupo') => ({
  coversReportedBehavior: true,
  checks: [{ reportedFact: fact, prediction: 'Si perteneciera a otro grupo, tampoco aparecería en este listado.', assessment }],
});

// Respect the contract sent to the provider. With the old contract the same
// simulated reviewer supplies only its flat approval, reproducing the gap.
function provider(replies: unknown[]) {
  const run = vi.fn(async (_prompt: string, schema: any) => {
    const next = replies.shift();
    if (!next) throw Error('Unexpected provider turn');
    let reply = next;
    if (typeof next === 'object' && next !== null && 'causalFit' in next && !schema.properties?.causalFit) {
      const { causalFit: _, ...legacy } = next;
      reply = legacy;
    }
    return { text: JSON.stringify(reply), usage: { input: 100, cachedInput: 20, output: 50 } };
  });
  const close = vi.fn(async () => {}), session = vi.fn(() => ({ run }));
  return { run, session, close, factory: async () => ({ session, close }) };
}

describe('causal consistency before publishing a diagnostic report', () => {
  let root: string, source: CodeSource;
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'support-causal-fit-'));
    await mkdir(path.join(root, 'client/src/pages'), { recursive: true });
    await writeFile(path.join(root, 'client/src/pages/assets.tsx'), [
      'const visible = equipment.filter(item => item.groupId === activeGroup);',
      'const diagram = arrange(visible);',
      'const list = visible.map(renderRow);',
      'const initialGroup = groups[0].id;',
    ].join('\n'));
    source = new CodeSource(root, version);
  });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  const read = step('read_code', { path: 'client/src/pages/assets.tsx', start: 1, end: 4 });

  it('repairs a contradicted hypothesis even when the reviewer gives a flat approval', async () => {
    const agent = provider([
      read, step('report', { report: draft }), { approved: true, issues: [], causalFit: fit('contradicted') },
      step('report', { report: corrected }), { approved: true, issues: [], causalFit: fit('compatible') },
    ]);
    const result = await investigateWithCodex(ticket, source, options, agent.factory);
    expect(result.report.summary).toBe(corrected.summary);
    expect(result.report.certainty).toBe('hipotesis');
    expect(result.semanticAudits).toBe(2);
    expect(result.calls).toBe(1);
    expect(agent.run).toHaveBeenCalledTimes(5);
    expect(agent.session).toHaveBeenCalledTimes(3);
    expect(String(agent.run.mock.calls[3][0])).toContain('aparece en el listado de este grupo');
    expect(result.stages?.some(event => event.stage === 'audit' && event.outcome === 'rejected')).toBe(true);
    expect(result.report).not.toHaveProperty('causalFit');
    expect(agent.close).toHaveBeenCalledOnce();
  });

  it('stops within the existing correction allowance if both reviews report the same contradiction', async () => {
    const rejection = { approved: true, issues: [], causalFit: fit('contradicted') };
    const agent = provider([read, step('report', { report: draft }), rejection, step('report', { report: draft }), rejection]);
    await expect(investigateWithCodex(ticket, source, options, agent.factory)).rejects.toMatchObject({
      code: 'evidence_semantic_rejected', semanticAudits: 2, knownUsage: { input: 500, cachedInput: 100, output: 250 },
    });
    expect(agent.run).toHaveBeenCalledTimes(5);
    expect(agent.close).toHaveBeenCalledOnce();
  });

  it('does not accept a reviewer inventing the user observation that makes its hypothesis fit', async () => {
    const agent = provider([read, step('report', { report: draft }), {
      approved: true, issues: [], causalFit: fit('compatible', 'El equipo está listado bajo otro grupo.'),
    }]);
    await expect(investigateWithCodex(ticket, source, options, agent.factory)).rejects.toMatchObject({
      code: 'codex_review_protocol', semanticAudits: 1, knownUsage: { input: 300, cachedInput: 60, output: 150 },
    });
    expect(agent.run).toHaveBeenCalledTimes(3);
  });

  it('allows a bounded hypothesis with an unknown operational condition and no invented code evidence', async () => {
    const uncertainTicket = { ...ticket, actual: 'El registro recién creado no aparece en pantalla.' };
    const bounded = { ...draft, summary: 'Falta comprobar qué vista estaba seleccionada.', cause: 'No se determinó la causa.', evidence: [] };
    const agent = provider([step('report', { report: bounded }), {
      approved: true, issues: [], causalFit: fit('unverified', 'no aparece en pantalla'),
    }]);
    const result = await investigateWithCodex(uncertainTicket, source, options, agent.factory);
    expect(result.report).toMatchObject({ certainty: 'hipotesis', recommendedAction: 'verification', evidence: [] });
    expect(result.calls).toBe(0);
    expect(result.semanticAudits).toBe(1);
    expect(agent.run).toHaveBeenCalledTimes(2);
  });

  it('requires lowering certainty before an unverified condition can pass the existing review cycle', async () => {
    const strong = { ...draft, certainty: 'sustentado_en_codigo' };
    const agent = provider([
      read, step('report', { report: strong }), { approved: true, issues: [], causalFit: fit('unverified') },
      step('report', { report: corrected }), { approved: true, issues: [], causalFit: fit('unverified') },
    ]);
    const result = await investigateWithCodex(ticket, source, options, agent.factory);
    expect(result.report.certainty).toBe('hipotesis');
    expect(result.semanticAudits).toBe(2);
    expect(agent.run).toHaveBeenCalledTimes(5);
  });

  it('rejects a missing causal review as malformed while retaining all known usage', async () => {
    const agent = provider([read, step('report', { report: draft }), { approved: true, issues: [] }]);
    await expect(investigateWithCodex(ticket, source, options, agent.factory)).rejects.toMatchObject({
      code: 'codex_review_protocol', knownUsage: { input: 300, cachedInput: 60, output: 150 }, usageIncomplete: false,
    });
    expect(agent.run).toHaveBeenCalledTimes(3);
  });

  it('keeps code-quote validation for human feedback even when the causal review agrees', async () => {
    const feedbackTicket = { ...ticket, workflowEvents: [{ kind: 'revise', at: '2026-12-05', comment: 'Compará las dos vistas.' }] } as SupportTicket;
    const checks = [{ topic: 'cause', field: 'cause' }, { topic: 'repair', field: 'proposal' }, { topic: 'tests', field: 'cause' }]
      .map(check => ({ ...check, supported: true, reason: 'Supuesto respaldo.', counterexample: 'El informe parece compatible.', evidenceIndex: 0, codeQuote: 'código que no se leyó' }));
    const agent = provider([read, step('report', { report: draft }), { approved: true, issues: [], checks, causalFit: fit('compatible') }]);
    await expect(investigateWithCodex(feedbackTicket, source, options, agent.factory)).rejects.toMatchObject({ code: 'codex_review_protocol' });
  });
});

describe('observation ownership and bounded causal decisions', () => {
  it('accepts whitespace and Unicode normalization without accepting a paraphrased new fact', () => {
    const input = { ...ticket, actual: 'El catálogo\n  está vacío.' };
    expect(validCausalFitFacts(causalFitSchema.parse(fit('compatible', 'catálogo está vacío'.normalize('NFD'))), input)).toBe(true);
    expect(validCausalFitFacts(causalFitSchema.parse(fit('compatible', 'El catálogo muestra otro grupo.')), input)).toBe(false);
  });

  it('uses human messages, human revisions and screenshot observations, without trusting assistant text or expectations', () => {
    const input = {
      ...ticket, actual: 'La vista abre.', expected: 'El resultado esperado es correcto.',
      visualContext: 'La captura muestra un indicador rojo.',
      messages: [{ id: 'a', author: 'assistant', text: 'El equipo pertenece a otro grupo.', createdAt: '2026-12-05' },
        { id: 'u', author: 'user', text: 'También falta el contador.', createdAt: '2026-12-05' }],
      workflowEvents: [{ kind: 'revise', at: '2026-12-05', comment: 'El indicador antes estaba en verde.' }],
    } as SupportTicket;
    for (const fact of ['También falta el contador.', 'indicador rojo', 'antes estaba en verde'])
      expect(validCausalFitFacts(causalFitSchema.parse(fit('compatible', fact)), input)).toBe(true);
    for (const fact of ['El equipo pertenece a otro grupo.', 'El resultado esperado es correcto.'])
      expect(validCausalFitFacts(causalFitSchema.parse(fit('compatible', fact)), input)).toBe(false);
  });

  it('rejects absent coverage or an unexplained observation even with a hypothesis label', () => {
    expect(causalFitIssues(causalFitSchema.parse({ ...fit('compatible'), coversReportedBehavior: false }), draft)).not.toEqual([]);
    for (const assessment of ['contradicted', 'unexplained'])
      expect(causalFitIssues(causalFitSchema.parse(fit(assessment)), draft)).not.toEqual([]);
  });

  it('preserves bounded uncertainty and still prevents a speculative code change', () => {
    const uncertain = causalFitSchema.parse(fit('unverified'));
    expect(causalFitIssues(uncertain, draft)).toEqual([]);
    expect(causalFitIssues(uncertain, { ...draft, recommendedAction: 'no_change' })).toEqual([]);
    expect(causalFitIssues(uncertain, { ...draft, certainty: 'sustentado_en_codigo' })).not.toEqual([]);
    expect(causalFitIssues(uncertain, { ...draft, recommendedAction: 'code_change' })).not.toEqual([]);
  });

  it('bounds the correction payload and requires a nonempty prediction', () => {
    expect(causalFitSchema.safeParse({ ...fit('compatible'), checks: [] }).success).toBe(false);
    expect(causalFitSchema.safeParse({ ...fit('compatible'), checks: [{ ...fit('compatible').checks[0], prediction: '' }] }).success).toBe(false);
    const extreme = causalFitSchema.parse({ coversReportedBehavior: false, checks: Array.from({ length: 6 }, () => ({
      reportedFact: '\u0001'.repeat(240), prediction: 'p'.repeat(300), assessment: 'contradicted',
    })) });
    const issues = causalFitIssues(extreme, draft);
    expect(issues.length).toBeLessThanOrEqual(4);
    expect(issues.every(issue => issue.length <= 700)).toBe(true);
  });

  it('requires the new certificate in both review variants without weakening their prior verdict consistency', () => {
    expect(causalReviewSchema.safeParse({ approved: true, issues: [] }).success).toBe(false);
    expect(causalFeedbackReviewSchema.safeParse({ approved: true, issues: [], checks: [] }).success).toBe(false);
    expect(causalReviewSchema.safeParse({ approved: true, issues: ['Una contradicción material.'], causalFit: fit('compatible') }).success).toBe(false);
    expect(causalReviewSchema.safeParse({ approved: false, issues: [], causalFit: fit('contradicted') }).success).toBe(false);
  });
});
