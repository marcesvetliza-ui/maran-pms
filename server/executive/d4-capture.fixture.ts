import { capture, type Historical, type RemoteSource, type CaptureKey, type Phase, type Metrics } from './d4-runtime';

if (process.env.NODE_ENV === 'test' && process.send) {
  process.once('message',async (r: { historical: Historical; source: RemoteSource; key: CaptureKey; pause: Phase }) => {
    const metrics: Metrics = {};
    try {
      const status = await capture(r.historical,r.source,r.key,metrics,undefined,async phase => {
        if (phase !== r.pause) return;
        process.send!({phase,metrics:{...metrics}});
        await new Promise<void>(resolve => process.once('message',() => resolve()));
      });
      process.send!({status,metrics});
    } catch { process.send!({status:'failed',metrics}); process.exitCode=1; }
    finally { process.disconnect(); }
  });
}
