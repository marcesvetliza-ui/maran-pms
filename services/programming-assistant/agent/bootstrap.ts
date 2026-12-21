import type pg from 'pg';
import { officialRuntime } from './runtime';
import { PersistentAgentBudget } from './budget';

export function agentConfiguration(env: NodeJS.ProcessEnv) {
  if (env.SUPPORT_AGENT_ENABLED !== 'true') return null;
  if (env.APP_ENV !== 'pilot' || env.SUPPORT_CONVERSATIONAL_ENABLED !== 'true' || env.SUPPORT_INVESTIGATOR !== 'codex' ||
      env.SUPPORT_CODEX_TRANSPORT !== 'responses' || env.SUPPORT_WORKFLOW_SIMULATION_ENABLED === 'true')
    throw Error('El agente requiere el chat de la demo con Responses, sin simulación.');
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(env.SUPPORT_INSTALLATION_ID || ''))
    throw Error('Configurar SUPPORT_INSTALLATION_ID en el PMS y el asistente.');
  const cap=env.SUPPORT_AGENT_DAILY_CAP_USD===undefined?1:Number(env.SUPPORT_AGENT_DAILY_CAP_USD);
  if(!Number.isFinite(cap)||cap<0.1||cap>1||Math.round(cap*100)!==cap*100)throw Error('El presupuesto diario debe estar entre USD 0,10 y USD 1,00.');
  return { installationId: env.SUPPORT_INSTALLATION_ID!, propertyName: env.SUPPORT_PROPERTY_NAME || 'Demo de Xenia',
    model: 'gpt-6.2-sol' as const, dailyCapMicros: Math.round(cap*1000000), responseLimit: 20, investigationLimit: 2, attemptLimitMicros: Math.min(500000,Math.round(cap*1000000)) };
}

export function agentFactory(settings: NonNullable<ReturnType<typeof agentConfiguration>>, apiKey: string, networkFetch: typeof fetch = fetch) {
  return async (pool: pg.Pool) => {
    const budget = new PersistentAgentBudget(pool, settings.installationId);
    await budget.initialize();
    return officialRuntime({ ...settings, apiKey, fetch: networkFetch, budget, mode: 'live', paidAuthorized: true,
      maxOutput: 2500, caseLimitMicros: settings.attemptLimitMicros });
  };
}
