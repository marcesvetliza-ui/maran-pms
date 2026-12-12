import { expect, it } from "vitest";
import { countLeaveDays } from "./hr-organization";

it("distingue días corridos, lunes a viernes y fechas manuales al cruzar un mes",()=>{
  expect(countLeaveDays("2026-07-31","2026-08-03","Corridos")).toBe(4);
  expect(countLeaveDays("2026-07-31","2026-08-03","Lunes a viernes")).toBe(2);
  expect(countLeaveDays("2026-08-01","2026-08-03","Manual",["2026-07-31","2026-08-03","2026-08-03"])).toBe(1);
  expect(countLeaveDays("2026-07-31","2026-08-03","Sin definir")).toBeNull();
});

it("excluye una participación pendiente de las novedades validables del mes", async()=>{
  const {isMonthlyNoteEligible}=await import("./hr-monthly");
  const base={id:"1",type:"Capacitación",kind:"anotacion",state:"registrada",startOn:"2026-08-01",endOn:"2026-08-01",description:"Prueba",confidential:false,approved:false};
  expect(isMonthlyNoteEligible({...base,training:{participation:"Pendiente",durationMinutes:30}})).toBe(false);
  expect(isMonthlyNoteEligible({...base,training:{participation:"Realizada",durationMinutes:30}})).toBe(true);
});
