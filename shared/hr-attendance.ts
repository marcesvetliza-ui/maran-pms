import { z } from "zod";
import { hrDate } from "./hr";

export const instant = z
  .string()
  .datetime({ offset: true })
  .refine((s) => Number.isFinite(Date.parse(s)), "Horario inválido");
export const contractInput = z
  .object({
    kind: z.enum(["Permanente", "Plazo fijo", "Extra", "Pasantía", "Otra"]),
    startsOn: hrDate,
    endsOn: hrDate.nullable(),
    position: z.string().trim().max(120),
    expectedVersion: z.number().int().nonnegative().optional(),
  })
  .strict()
  .refine(
    (x) => !x.endsOn || x.endsOn >= x.startsOn,
    "El vencimiento no puede ser anterior al inicio",
  );
export const shiftInput = z
  .object({
    startsAt: instant,
    endsAt: instant,
    note: z.string().trim().max(300).default(""),
  })
  .strict()
  .refine(
    (x) =>
      Date.parse(x.endsAt) - Date.parse(x.startsAt) >= 60000 &&
      Date.parse(x.endsAt) - Date.parse(x.startsAt) <= 24 * 3600000,
    "El turno debe durar entre un minuto y 24 horas",
  );
export const clockRecord = z
  .object({
    externalId: z.string().trim().min(1).max(160),
    code: z.string().trim().min(1).max(80),
    at: instant,
    direction: z.enum(["in", "out"]),
  })
  .strict();
export const clockBatch = z
  .object({ records: z.array(clockRecord).min(1).max(1000) })
  .strict();
export type ClockRecord = z.infer<typeof clockRecord>;
export type Punch = {
  id: string;
  employeeId: string;
  at: string;
  direction: "in" | "out";
  origin?: string;
};
export type ClockCorrection = {
  id: string;
  employeeId: string;
  targetId: string | null;
  at: string | null;
  direction: "in" | "out" | null;
  state: string;
};

export function effectivePunches(
  original: Punch[],
  corrections: ClockCorrection[],
): Punch[] {
  const approved = corrections.filter((c) => c.state === "aprobada");
  const voided = new Set(approved.map((c) => c.targetId).filter(Boolean));
  return [
    ...original.filter((p) => !voided.has(p.id)),
    ...approved
      .filter((c) => c.at && c.direction)
      .map((c) => ({
        id: c.id,
        employeeId: c.employeeId,
        at: c.at!,
        direction: c.direction!,
        origin: "Corrección aprobada",
      })),
  ].sort(
    (a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id),
  );
}

/** Recorded time, never payroll/overtime. Repeated entry requires review instead of inventing an exit. */
export function attendanceSummary(
  punches: Punch[],
  start: number,
  end: number,
  now = Date.now(),
) {
  let entered: Punch | undefined;
  let repeated = false;
  let milliseconds = 0;
  const anomalies: string[] = [];
  const cutoff = Math.min(end, now);
  for (const p of [...punches].sort(
    (a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id),
  )) {
    const time = Date.parse(p.at);
    if (time > now) continue;
    if (p.direction === "in") {
      if (entered) repeated = true;
      else {
        entered = p;
        repeated = false;
      }
    } else if (entered) {
      if (time > start && Date.parse(entered.at) < end) {
        if (repeated) anomalies.push("Ingreso repetido sin salida");
        if (time - Date.parse(entered.at) > 24 * 3600000)
          anomalies.push("Intervalo registrado de más de 24 horas");
        if (time === Date.parse(entered.at))
          anomalies.push("Entrada y salida con el mismo horario");
      }
      milliseconds += Math.max(
        0,
        Math.min(time, cutoff) - Math.max(Date.parse(entered.at), start),
      );
      entered = undefined;
    } else if (time >= start && time < end)
      anomalies.push("Salida sin ingreso");
  }
  if (entered && repeated && Date.parse(entered.at) < end)
    anomalies.push("Ingreso repetido sin salida");
  const stale =
    !!entered &&
    Date.parse(entered.at) < end &&
    now - Date.parse(entered.at) >= 24 * 3600000;
  if (stale) anomalies.push("Ingreso de más de 24 horas sin salida");
  const present =
    !!entered &&
    Date.parse(entered.at) < end &&
    !stale &&
    anomalies.length === 0;
  if (present)
    milliseconds += Math.max(
      0,
      cutoff - Math.max(Date.parse(entered!.at), start),
    );
  return {
    present,
    since: present ? entered!.at : null,
    minutes: Math.floor(milliseconds / 60000),
    anomalies: [...new Set(anomalies)],
  };
}

/** Small RFC4180 reader, including quoted delimiters/newlines. No guessing of date or direction conventions. */
export function parseClockCsv(
  text: string,
  config: {
    delimiter: "," | ";" | "\t";
    code: string;
    at: string;
    direction: string;
    inValue: string;
    outValue: string;
    dateFormat: "iso" | "ymd" | "dmy";
  },
): ClockRecord[] {
  if (text.length > 2_000_000) throw new Error("El archivo supera 2 MB");
  if (config.inValue === config.outValue)
    throw new Error("Entrada y salida deben tener valores diferentes");
  const rows: string[][] = [];
  let row: string[] = [],
    field = "",
    quoted = false,
    closed = false;
  const push = () => {
    row.push(field);
    field = "";
    closed = false;
  };
  const finish = () => {
    push();
    if (row.some((v) => v.trim())) rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else field += c;
    } else if (c === '"') {
      if (field || closed) throw new Error("CSV con comillas inválidas");
      quoted = true;
    } else if (c === config.delimiter) push();
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      finish();
    } else {
      if (closed && c.trim()) throw new Error("CSV con campo inválido");
      if (!closed) field += c;
    }
  }
  if (quoted) throw new Error("CSV con comillas sin cerrar");
  if (field || row.length) finish();
  const header =
    rows.shift()?.map((v) => v.replace(/^\ufeff/, "").trim()) ?? [];
  if (new Set(header).size !== header.length)
    throw new Error("Hay columnas repetidas");
  const indices = [config.code, config.at, config.direction].map((key) =>
    header.indexOf(key),
  );
  if (indices.some((i) => i < 0))
    throw new Error("Revisá los nombres de las columnas");
  if (!rows.length || rows.length > 1000)
    throw new Error("Importá entre 1 y 1000 fichadas por archivo");
  return rows.map((r, index) => {
    if (r.length !== header.length)
      throw new Error(`Fila ${index + 2}: cantidad de columnas incorrecta`);
    const code = r[indices[0]].trim(),
      raw = r[indices[1]].trim(),
      value = r[indices[2]].trim();
    let at = raw;
    if (config.dateFormat !== "iso") {
      const match =
        config.dateFormat === "ymd"
          ? /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(
              raw,
            )
          : /^(\d{2})\/(\d{2})\/(\d{4})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(
              raw,
            );
      if (!match)
        throw new Error(`Fila ${index + 2}: formato de fecha incorrecto`);
      const [year, month, day] =
        config.dateFormat === "ymd"
          ? [match[1], match[2], match[3]]
          : [match[3], match[2], match[1]];
      hrDate.parse(`${year}-${month}-${day}`);
      at = `${year}-${month}-${day}T${match[4]}:${match[5]}:${match[6] ?? "00"}-03:00`;
    }
    const direction =
      value === config.inValue
        ? "in"
        : value === config.outValue
          ? "out"
          : null;
    if (!direction)
      throw new Error(`Fila ${index + 2}: entrada/salida desconocida`);
    // Canonical source key stays stable across overlapping exports and row reordering.
    return clockRecord.parse({
      externalId: `${code}|${new Date(instant.parse(at)).toISOString()}|${direction}`,
      code,
      at,
      direction,
    });
  });
}
