import { useState } from "react";
import {
  render,
  screen,
  fireEvent,
  within,
  cleanup,
} from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { CostingWorksheet } from "./worksheet";
import { CostingPriceSummary, CostingAttendancePreview } from "./price-summary";
import {
  emptyCosting,
  calculateCosting,
  type CostingDocument,
  type CostingLine,
} from "@shared/costings";
const line = (
  key: string,
  name: string,
  categoryName: string,
  mode: CostingLine["mode"],
  unitCost: string,
  quantity = "1",
): CostingLine => ({
  key,
  name,
  categoryId: categoryName,
  categoryName,
  catalogItemId: null,
  mode,
  quantity,
  multiplier: "1",
  unit: "unidad",
  unitCost,
  taxTreatment: "effective",
  costVatPercent: "21",
});
const initial: CostingDocument = {
  ...emptyCosting(),
  title: "Cena especial",
  people: 120,
  target: "40000",
  manualFinalPrice: "115000",
  lines: [
    line("menu", "Menú", "Cocina", "per_person", "16050"),
    line("staff", "Salón", "Personal", "quantity", "52200", "5"),
    line("venue", "Alquiler", "Espacios", "fixed", "1000000"),
  ],
};
function Model({ disabled = false }: { disabled?: boolean }) {
  const [document, setDocument] = useState(() => structuredClone(initial)),
    totals = calculateCosting(document);
  const update = <K extends keyof CostingDocument>(
    key: K,
    value: CostingDocument[K],
  ) => setDocument((d) => ({ ...d, [key]: value }));
  return (
    <>
      <CostingWorksheet
        document={document}
        totals={totals}
        disabled={disabled}
        setLine={(key, patch) =>
          update(
            "lines",
            document.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)),
          )
        }
        remove={(key) =>
          update(
            "lines",
            document.lines.filter((l) => l.key !== key),
          )
        }
        canAdd={() => true}
        add={() => {}}
      />
      <CostingPriceSummary
        document={document}
        totals={totals}
        disabled={disabled}
        update={update}
      />
      <CostingAttendancePreview document={document} totals={totals} />
    </>
  );
}
afterEach(cleanup);
it("muestra todas las categorías y permite ajustar jornadas sin perder el cálculo de personal", () => {
  render(<Model />);
  expect(screen.getByLabelText("Nombre de Menú")).toBeVisible();
  expect(screen.getByLabelText("Nombre de Salón")).toBeVisible();
  expect(screen.getByLabelText("Nombre de Alquiler")).toBeVisible();
  const personal = screen.getByRole("region", { name: "Categoría Personal" });
  expect(personal).toHaveTextContent("261.000,00");
  expect(screen.getByTestId("costing-total")).toHaveTextContent("3.187.000,00");
  fireEvent.click(screen.getByLabelText("Ajustes de Salón"));
  fireEvent.change(screen.getByLabelText("Factor de Salón"), {
    target: { value: "2" },
  });
  expect(personal).toHaveTextContent("522.000,00");
  expect(screen.getByTestId("costing-total")).toHaveTextContent("3.448.000,00");
  expect(initial.lines[1].multiplier).toBe("1");
});
it("distingue un precio elegido del sugerido y permite volver al sugerido dejando el campo vacío", () => {
  render(<Model />);
  expect(
    screen.getByRole("complementary", { name: "Resumen del costeo" }),
  ).toHaveTextContent("13.800.000,00");
  fireEvent.change(screen.getByLabelText("Precio final manual"), {
    target: { value: "" },
  });
  expect(screen.getByLabelText("Precio final manual")).toHaveValue(null);
  expect(
    screen.getByRole("complementary", { name: "Resumen del costeo" }),
  ).toHaveTextContent("9.664.269,60");
});
it("simula asistencia con personal y alquiler fijos, conservando precio por persona y sin modificar el original", () => {
  render(<Model disabled />);
  const preview = screen.getByRole("region", {
    name: "Simulador de asistencia",
  });
  expect(
    within(preview).getByRole("heading", { name: "90 invitados" })
      .parentElement,
  ).toHaveTextContent("30.061,11");
  expect(
    within(preview).getByRole("heading", { name: "150 invitados" })
      .parentElement,
  ).toHaveTextContent("24.456,67");
  expect(screen.getByLabelText("Invitados")).toHaveValue(120);
  expect(screen.getByLabelText("Invitados")).toBeDisabled();
  expect(initial.people).toBe(120);
  expect(initial.manualFinalPrice).toBe("115000");
});
it("conserva el IVA recuperable en los ajustes del ítem sin tratar el precio de compra como costo neto", () => {
  render(<Model />);
  fireEvent.click(screen.getByLabelText("Ajustes de Salón"));
  fireEvent.change(screen.getByLabelText("Tratamiento IVA de Salón"), {
    target: { value: "recoverable" },
  });
  expect(screen.getByLabelText("IVA recuperable de Salón")).toHaveValue(21);
  expect(screen.getByTestId("costing-total")).toHaveTextContent("3.141.702,48");
});
