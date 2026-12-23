import { calculate, type Historical, type Metrics } from './d4-runtime';

if (process.env.NODE_ENV === 'test' && process.send) {
  process.once('message', async (request: { historical: Historical; id: string; revision: number }) => {
    const metrics: Metrics = {};
    try {
      const status = await calculate(request.historical, request.id, request.revision, metrics);
      process.send!({ status, metrics });
    } catch {
      process.send!({ status: 'failed', metrics });
      process.exitCode = 1;
    } finally { process.disconnect(); }
  });
}
