import { expect, it } from "vitest";
import {
  passInput,
  sourceAction,
  followupInput,
  handoverItemLink,
  handoverItemProgress,
  handoverOverdue,
  type HandoverItem,
} from "./receptionHandover";
const item = {
  kind: "stay_note",
  id: "test/note",
  sourceFingerprint: "a".repeat(64),
  isResolved: false,
  followup: {
    ownerId: "u",
    ownerName: "Recepción",
    dueOn: "2026-11-01",
    version: 1,
  },
} as HandoverItem;
it("separa pendiente, resuelto, modificado y origen no disponible, sin falsos cambios por el orden JSONB", () => {
  const reordered = {
    ...item,
    followup: {
      version: 1,
      dueOn: "2026-11-01",
      ownerName: "Recepción",
      ownerId: "u",
    },
  };
  expect(handoverItemProgress(item, reordered)).toBe("Pendiente");
  expect(handoverItemProgress(item, { ...item, isResolved: true })).toBe(
    "Resuelto",
  );
  expect(
    handoverItemProgress(item, { ...item, sourceFingerprint: "b".repeat(64) }),
  ).toBe("Pendiente con cambios");
  expect(handoverItemProgress(item, null)).toBe("Origen no disponible");
});
it("permite pases informativos o con pendientes vencidos y exige referencias únicas sin identidad enviada por el cliente", () => {
  const pass = {
    requestId: "6584fd9b-3305-4e2a-9d88-dc1e32aa838b",
    title: "Pase de Recepción",
    message: "",
    recipientId: null,
    items: [],
  };
  expect(passInput.safeParse(pass).success).toBe(true);
  expect(handoverOverdue(item, "2026-12-03")).toBe(true);
  expect(
    passInput.safeParse({ ...pass, items: [{ kind: item.kind, id: item.id }] })
      .success,
  ).toBe(true);
  expect(
    passInput.safeParse({
      ...pass,
      items: [
        { kind: item.kind, id: item.id },
        { kind: item.kind, id: item.id },
      ],
    }).success,
  ).toBe(false);
  expect(
    passInput.safeParse({ ...pass, createdBy: "Otro operador" }).success,
  ).toBe(false);
});
it("vincula el origen sin resolverlo y valida fechas y acciones explícitas", () => {
  expect(handoverItemLink(item)).toBe(
    "/hospitality?tab=stay-notes&noteId=test%2Fnote",
  );
  expect(handoverItemLink({ ...item, kind: "general" })).toBeNull();
  expect(
    followupInput.safeParse({
      ownerId: null,
      dueOn: "2026-02-30",
      expectedVersion: 0,
    }).success,
  ).toBe(false);
  expect(
    sourceAction.safeParse({
      action: "resolve",
      expectedFingerprint: "a".repeat(64),
      resolvedBy: "Otro",
    }).success,
  ).toBe(false);
});
