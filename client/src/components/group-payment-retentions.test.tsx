import { useState } from "react";
import { render, screen, within, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { GroupPaymentRetentions } from "./group-payment-retentions";
import type { GroupRetentionInput } from "@shared/groupRetentions";
afterEach(cleanup);
function Harness() {
  const [value, onChange] = useState<GroupRetentionInput[]>([]);
  return (
    <GroupPaymentRetentions
      rowIndex={0}
      netAmount={70}
      value={value}
      onChange={onChange}
    />
  );
}
it("adds independent retentions, offers all six types and removes only the selected row", async () => {
  render(<Harness />);
  const user = userEvent.setup();
  await user.click(
    screen.getByRole("button", { name: "Agregar retención al medio 1" }),
  );
  await user.click(
    screen.getByRole("combobox", { name: "Tipo de retención 1 del medio 1" }),
  );
  const list = screen.getByRole("listbox");
  for (const label of ["Ganancias", "IIBB", "SUSS", "THISPYS", "IVA", "Otros"])
    expect(
      within(list).getByRole("option", { name: `Retención ${label}` }),
    ).toBeInTheDocument();
  await user.click(
    within(list).getByRole("option", { name: "Retención Ganancias" }),
  );
  await user.type(
    screen.getByLabelText("Monto de retención 1 del medio 1"),
    "10",
  );
  await user.click(
    screen.getByRole("button", { name: "Agregar retención al medio 1" }),
  );
  await user.type(
    screen.getByLabelText("Monto de retención 2 del medio 1"),
    "5",
  );
  expect(
    screen.getByText("Neto 70,00 + Retenciones 15,00 = Cubre 85,00"),
  ).toBeInTheDocument();
  await user.click(
    screen.getByRole("button", { name: "Quitar retención 1 del medio 1" }),
  );
  expect(screen.getByLabelText("Monto de retención 1 del medio 1")).toHaveValue(
    5,
  );
  expect(
    screen.getByRole("combobox", { name: "Tipo de retención 1 del medio 1" }),
  ).toHaveTextContent("IIBB");
});
