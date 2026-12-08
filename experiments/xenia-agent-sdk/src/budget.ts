import pg from "pg";
import { randomUUID } from "node:crypto";
import {
  pricedUsage,
  SupportPaused,
} from "../../../services/programming-assistant/chat-store";

export type Usage = { input: number; output: number; cached: number };
export class LabBudget {
  constructor(
    readonly pool: pg.Pool,
    readonly experiment: string,
    readonly limitMicros: number,
    readonly mode: "fixture" | "live",
  ) {
    if (
      !/^[a-zA-Z0-9_-]{1,80}$/.test(experiment) ||
      !Number.isSafeInteger(limitMicros) ||
      limitMicros < 1 ||
      limitMicros > 10_000_000
    )
      throw Error("Presupuesto del ensayo inválido; máximo US$10 total.");
  }
  async initialize() {
    await this.pool
      .query(`CREATE TABLE IF NOT EXISTS xenia_agent_experiments(id text PRIMARY KEY,limit_micros bigint NOT NULL,mode text NOT NULL);
      CREATE TABLE IF NOT EXISTS xenia_agent_calls(id uuid PRIMARY KEY,experiment text NOT NULL REFERENCES xenia_agent_experiments(id),installation text NOT NULL,candidate text NOT NULL,case_id uuid NOT NULL,attempt_id uuid NOT NULL,reserved_micros bigint NOT NULL,actual_micros bigint,status text NOT NULL,input_tokens bigint,output_tokens bigint,cached_tokens bigint,provider_id text,created_at timestamptz NOT NULL DEFAULT now());`);
    await this.pool.query(
      "INSERT INTO xenia_agent_experiments VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
      [this.experiment, this.limitMicros, this.mode],
    );
    const row = (
      await this.pool.query(
        "SELECT * FROM xenia_agent_experiments WHERE id=$1",
        [this.experiment],
      )
    ).rows[0];
    if (Number(row.limit_micros) !== this.limitMicros || row.mode !== this.mode)
      throw Error(
        "El presupuesto o modo del ensayo cambió; no se reinicia silenciosamente.",
      );
  }
  async reserve(
    installation: string,
    candidate: string,
    caseId: string,
    attemptId: string,
    caseLimit: number,
    input: number,
    output: number,
  ) {
    const amount = pricedUsage(Math.ceil(input * 1.1) + 1024, output),
      db = await this.pool.connect();
    try {
      await db.query("BEGIN");
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
        this.experiment,
      ]);
      const rows = (
        await db.query(
          "SELECT status,reserved_micros,actual_micros,attempt_id,created_at FROM xenia_agent_calls WHERE experiment=$1",
          [this.experiment],
        )
      ).rows;
      if (
        rows.some(
          (row) =>
            row.status === "unknown" ||
            (row.status === "reserved" &&
              Date.now() - new Date(row.created_at).getTime() > 360000),
        )
      )
        throw new SupportPaused(
          "unreconciled",
          "Hay consumo pendiente de verificar en el ensayo.",
        );
      const cost = (row: any) =>
        row.status === "settled"
          ? Number(row.actual_micros)
          : row.status === "reserved" || row.status === "unknown"
            ? Number(row.reserved_micros)
            : 0;
      const total = rows.reduce((n, row) => n + cost(row), 0),
        caseTotal = rows
          .filter((row) => row.attempt_id === attemptId)
          .reduce((n, row) => n + cost(row), 0);
      if (total + amount > this.limitMicros || caseTotal + amount > caseLimit)
        throw new SupportPaused(
          "lab_budget",
          "El presupuesto del ensayo o del intento no permite otra llamada.",
        );
      const id = randomUUID();
      await db.query(
        `INSERT INTO xenia_agent_calls(id,experiment,installation,candidate,case_id,attempt_id,reserved_micros,status) VALUES($1,$2,$3,$4,$5,$6,$7,'reserved')`,
        [
          id,
          this.experiment,
          installation,
          candidate,
          caseId,
          attemptId,
          amount,
        ],
      );
      await db.query("COMMIT");
      return id;
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    } finally {
      db.release();
    }
  }
  async cancel(id: string) {
    await this.pool.query(
      "UPDATE xenia_agent_calls SET status='cancelled' WHERE id=$1 AND experiment=$2 AND status='reserved'",
      [id, this.experiment],
    );
  }
  async unknown(id: string) {
    await this.pool.query(
      "UPDATE xenia_agent_calls SET status='unknown' WHERE id=$1 AND experiment=$2 AND status='reserved'",
      [id, this.experiment],
    );
  }
  async settle(id: string, usage: Usage, providerId: string) {
    const actual = pricedUsage(usage.input, usage.output, usage.cached);
    const r = await this.pool.query(
      `UPDATE xenia_agent_calls SET actual_micros=$3,status=CASE WHEN $3<=reserved_micros THEN 'settled' ELSE 'unknown' END,input_tokens=$4,output_tokens=$5,cached_tokens=$6,provider_id=$7 WHERE id=$1 AND experiment=$2 AND status='reserved' RETURNING status`,
      [
        id,
        this.experiment,
        actual,
        usage.input,
        usage.output,
        usage.cached,
        providerId,
      ],
    );
    if (r.rows[0]?.status !== "settled")
      throw new SupportPaused(
        "unreconciled",
        "El consumo del ensayo necesita conciliación.",
      );
  }
  async summary() {
    const rows = (
      await this.pool.query(
        "SELECT candidate,status,count(*)::int AS calls,coalesce(sum(actual_micros),0)::bigint AS actual_micros,coalesce(sum(reserved_micros) FILTER(WHERE status IN ('reserved','unknown')),0)::bigint AS reserved_micros FROM xenia_agent_calls WHERE experiment=$1 GROUP BY candidate,status",
        [this.experiment],
      )
    ).rows;
    return {
      experiment: this.experiment,
      mode: this.mode,
      limitUsd: this.limitMicros / 1e6,
      rows,
    };
  }
}
