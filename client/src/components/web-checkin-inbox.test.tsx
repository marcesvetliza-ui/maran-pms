import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import type { WebCheckinInboxItem } from "@shared/webCheckin";
import { WebCheckinInbox } from "./web-checkin-inbox";

const base = { checkOutDate: "2026-07-20", completedAt: null, formId: null, canGenerate: false };
const items: WebCheckinInboxItem[] = [
  { ...base, reservationId: "one", formId: "historical", firstName: "Lucía", lastName: "Pérez",
    code: "MARAN-2026-000021", roomNumber: "507", checkInDate: "2026-07-18", status: "completed" },
  { ...base, reservationId: "two", firstName: "Lucía", lastName: "Pérez",
    code: "RES-000123", roomNumber: "203A", checkInDate: "2026-07-19", status: "pending", canGenerate: true },
  { ...base, reservationId: "three", firstName: "Ana", lastName: "Díaz",
    code: "RES-000124", roomNumber: null, checkInDate: "2026-08-03", status: "not_generated", canGenerate: true },
];

it("combina filtros para todos los estados y abre la ficha seleccionada sin generar enlaces", async () => {
  const user = userEvent.setup();
  const generate = vi.fn(), view = vi.fn();
  render(<WebCheckinInbox items={items} loading={false} error={false} generate={generate} view={view} busy={false} />);
  expect(screen.getByText("3 resultados")).toBeInTheDocument();
  await user.type(screen.getByLabelText("Nombre y apellido"), "PEREZ lucía");
  expect(screen.getByText("2 resultados")).toBeInTheDocument();
  await user.type(screen.getByLabelText("Código de reserva"), "maran-2026");
  expect(screen.getByText("1 resultado")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Ver ficha" }));
  expect(view).toHaveBeenCalledWith({ reservationId: "one", formId: "historical" });
  expect(screen.getByRole("link", { name: "Descargar PDF" })).toHaveAttribute("href", "/api/web-checkin/one/ficha.pdf?form=historical&download=1");
  await user.click(screen.getByRole("button", { name: "Limpiar filtros" }));
  await user.type(screen.getByLabelText("Código de reserva"), "res-000123");
  await user.type(screen.getByLabelText("Habitación"), "203a");
  fireEvent.change(screen.getByLabelText("Llegada desde"), { target: { value: "2026-07-19" } });
  fireEvent.change(screen.getByLabelText("Llegada hasta"), { target: { value: "2026-07-19" } });
  await user.selectOptions(screen.getByLabelText("Estado"), "pending");
  expect(screen.getByText("1 resultado")).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText("Estado"), "completed");
  expect(screen.getByText("No hay coincidencias para estos filtros.")).toBeInTheDocument();
  expect(generate).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Limpiar filtros" }));
  expect(screen.getByText("3 resultados")).toBeInTheDocument();
});

it("shows the declared birthday and vehicle without populating historical forms", () => {
  render(<WebCheckinInbox items={[{ ...items[0], guestDetails: { dateOfBirth: "1991-05-03", vehicle: { plate: "AA123BB", brand: "Toyota", model: "Yaris", color: "Azul" } } }, items[1]]} loading={false} error={false} generate={vi.fn()} busy={false} />);
  expect(screen.getByText("Nacimiento / cumpleaños: 03/05/1991")).toBeInTheDocument();
  expect(screen.getByText("Vehículo: AA123BB · Toyota · Yaris · Azul")).toBeInTheDocument();
  expect(screen.getAllByText(/Vehículo:/)).toHaveLength(1);
});
