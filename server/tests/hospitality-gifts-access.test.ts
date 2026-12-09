import { it, expect } from "vitest";
import { visibleHospitalityGiftAudit } from "../hospitalityGiftsAccess";
it("el registro general de auditoría no revela destinatarios ni importes sin permiso de presentes", () => {
  const other = { module: "inventory", details: "Movimiento de existencias" };
  const gifts = {
    module: "hospitality_gifts",
    details: "Datos privados del destinatario y comprobante",
  };
  expect(visibleHospitalityGiftAudit([other, gifts], false)).toEqual([other]);
  expect(visibleHospitalityGiftAudit([gifts], false)).toEqual([]);
  expect(visibleHospitalityGiftAudit([other, gifts], true)).toEqual([
    other,
    gifts,
  ]);
  expect(gifts.details).toContain("privados");
});
