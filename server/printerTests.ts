import type { Express } from 'express';
import type { PoolClient } from 'pg';
import { pool } from './db';
import { requireAuth, requireRole } from './auth';
import { printerTestInput, printerTestOutcome, printerTestPayload, type PrinterTest } from '@shared/printer-tests';

const columns = 'id,destination,copy_of AS "copyOf",status,created_at AS "createdAt"';
export function registerPrinterTestRoutes(app: Express) {
  const guards = [requireAuth, requireRole(['admin'])];
  app.get('/api/kitchen-printing/tests', ...guards, async (_req, res) => {
    try {
      const result = await pool.query(`SELECT DISTINCT ON (destination) ${columns} FROM kitchen_printer_tests ORDER BY destination,sequence DESC`);
      res.set('Cache-Control', 'no-store').json(result.rows);
    } catch { res.status(500).json({ error: 'No se pudo consultar el historial de pruebas.' }); }
  });
  app.post('/api/kitchen-printing/tests', ...guards, async (req, res) => {
    const parsed = printerTestInput.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Prueba inválida.' });
    const { id, destination, copyOf } = parsed.data;
    let client: PoolClient | undefined;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      // Serialize each destination across tabs/operators; a repeated request never dispatches again.
      await client.query("SELECT pg_advisory_xact_lock(hashtext('kitchen-printer-tests'),hashtext($1))", [destination]);
      const latest = (await client.query('SELECT id FROM kitchen_printer_tests WHERE destination=$1 ORDER BY sequence DESC LIMIT 1', [destination])).rows[0];
      if ((latest?.id || null) !== copyOf || (await client.query('SELECT id FROM kitchen_printer_tests WHERE id=$1', [id])).rowCount) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'La prueba ya fue registrada o cambió el historial. Consultá el resultado antes de repetir como COPIA.' });
      }
      const result = await client.query(`INSERT INTO kitchen_printer_tests(id,destination,copy_of,created_by,updated_by) VALUES($1,$2,$3,$4,$4) RETURNING ${columns}`, [id, destination, copyOf, req.user!.id]);
      const job = result.rows[0] as PrinterTest;
      // Save BEFORE returning the payload. A lost response leaves an uncertain attempt, never a queued retry.
      await client.query('COMMIT');
      res.status(201).json({ job, payload: printerTestPayload(job) });
    } catch {
      await client?.query('ROLLBACK').catch(() => undefined);
      res.status(500).json({ error: 'No se pudo registrar la prueba. Comprobá el historial antes de volver a intentar.' });
    } finally { client?.release(); }
  });
  app.patch('/api/kitchen-printing/tests/:id', ...guards, async (req, res) => {
    const parsed = printerTestOutcome.safeParse(req.body);
    if (!parsed.success || !printerTestInput.shape.id.safeParse(req.params.id).success) return res.status(400).json({ error: 'Resultado inválido.' });
    try {
      // A delayed HTTP acknowledgement must never overwrite an operator's physical confirmation.
      const result = await pool.query(`UPDATE kitchen_printer_tests SET status=$2,updated_by=$3,updated_at=now() WHERE id=$1 AND (status IN ('uncertain','responded') OR $2 IN ('printed','no_paper')) RETURNING ${columns}`, [req.params.id, parsed.data.status, req.user!.id]);
      if (!result.rows[0]) return res.status(409).json({ error: 'El resultado cambió o la prueba no existe. Volvé a consultar.' });
      res.json(result.rows[0]);
    } catch { res.status(500).json({ error: 'No se pudo guardar la confirmación. No se reenviará la prueba.' }); }
  });
}
