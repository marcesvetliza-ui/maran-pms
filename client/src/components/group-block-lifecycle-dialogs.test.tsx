import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { queryClient } from "@/lib/queryClient";
import {
  GroupBlockDeleteDialog,
  GroupSlotReleaseDialog,
  GroupReservationRestoreDialog,
} from "./group-block-lifecycle-dialogs";

let calls: Array<{ url: string; method: string; body: any }>;
let blocked = false,
  failSave = false;
const closed = vi.fn(),
  saved = vi.fn();
const deletePreview = {
  fingerprint: "a".repeat(64),
  canDelete: true,
  blockers: [],
  category: "Ejecutiva",
  quantity: 2,
  reservations: [
    {
      id: "r1",
      code: "ORIGINAL-403",
      roomNumber: "202",
      checkIn: "2031-03-10",
      checkOut: "2031-03-12",
    },
  ],
};
function restorePreview(rooms: any) {
  return {
    fingerprint: (rooms.r1 === "room2" ? "c" : "b").repeat(64),
    canRestore: !blocked,
    blockers: blocked ? ["La habitación ya no está disponible."] : [],
    recoveredActiveSlots: 2,
    rows: [
      {
        id: "r1",
        code: "ORIGINAL-403",
        category: "Ejecutiva",
        checkIn: "2031-03-10",
        checkOut: "2031-03-12",
        total: "166000.00",
        originalRoomNumber: "202",
        roomId: rooms.r1 || "room1",
        rooms: [
          { id: "room1", number: "202" },
          { id: "room2", number: "402" },
        ],
      },
    ],
    blocks: [
      {
        id: null,
        category: "Ejecutiva",
        beforeQuantity: 0,
        quantity: 4,
        checkIn: "2031-03-10",
        checkOut: "2031-03-12",
      },
    ],
  };
}
beforeEach(() => {
  queryClient.clear();
  vi.clearAllMocks();
  calls = [];
  blocked = false;
  failSave = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: any, options: any = {}) => {
      const method = options.method || "GET",
        body = options.body ? JSON.parse(options.body) : null;
      calls.push({ url: String(url), method, body });
      if (String(url).endsWith("/release-slot-preview"))
        return Response.json({
          fingerprint: "a".repeat(64),
          canRelease: !blocked,
          blockers: blocked ? ["El cupo tiene una reserva vinculada."] : [],
          groupName: "Grupo de ejemplo",
          category: "Premium",
          beforeQuantity: 8,
          afterQuantity: 7,
          linkedReservations: 7,
          checkIn: "2031-03-10",
          checkOut: "2031-03-12",
        });
      if (String(url).endsWith("/delete-preview"))
        return Response.json(deletePreview);
      if (String(url).endsWith("/restore-preview"))
        return Response.json(restorePreview(body.roomReassignments));
      if (failSave)
        return Response.json(
          {
            error: "La disponibilidad cambió. Revisá otra vez.",
            code: "GROUP_BLOCK_PREVIEW_STALE",
          },
          { status: 409 },
        );
      return method === "DELETE"
        ? new Response(null, { status: 204 })
        : Response.json({ restoredCount: 1 });
    }),
  );
});
afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
});
function mount(kind: "delete" | "restore") {
  render(
    <QueryClientProvider client={queryClient}>
      {kind === "delete" ? (
        <GroupBlockDeleteDialog
          blockId="block1"
          onClose={closed}
          onDeleted={saved}
        />
      ) : (
        <GroupReservationRestoreDialog
          groupId="group1"
          reservationIds={["r1"]}
          onClose={closed}
          onRestored={saved}
        />
      )}
    </QueryClientProvider>,
  );
}
const writes = () =>
  calls.filter(
    (c) => c.method === "DELETE" || c.url.endsWith("/restore-reservations"),
  );

it("opening and cancelling deletion only reads the exact rooms affected", async () => {
  mount("delete");
  expect(
    await screen.findByText(/Hab\. 202.*ORIGINAL-403/),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Eliminar y cancelar 1 reservas" }),
  ).toBeDisabled();
  expect(writes()).toEqual([]);
  await userEvent.click(screen.getByRole("button", { name: "Volver" }));
  expect(closed).toHaveBeenCalledOnce();
  expect(writes()).toEqual([]);
});
it("requires reason and explicit cancellation confirmation before sending the reviewed fingerprint", async () => {
  mount("delete");
  await screen.findByText(/Hab\. 202.*ORIGINAL-403/);
  const button = screen.getByRole("button", {
    name: "Eliminar y cancelar 1 reservas",
  });
  await userEvent.type(
    screen.getByLabelText("Motivo de eliminación"),
    "Bloque duplicado",
  );
  expect(button).toBeDisabled();
  await userEvent.click(screen.getByRole("checkbox"));
  await userEvent.click(button);
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(writes()).toEqual([
    {
      url: "/api/group-blocks/block1",
      method: "DELETE",
      body: {
        fingerprint: deletePreview.fingerprint,
        reason: "Bloque duplicado",
        confirmed: true,
      },
    },
  ]);
});
it("keeps the deletion open and requires another confirmation after a stale preview", async () => {
  failSave = true;
  mount("delete");
  await screen.findByText(/Hab\. 202.*ORIGINAL-403/);
  await userEvent.type(
    screen.getByLabelText("Motivo de eliminación"),
    "Bloque duplicado",
  );
  await userEvent.click(screen.getByRole("checkbox"));
  await userEvent.click(
    screen.getByRole("button", { name: "Eliminar y cancelar 1 reservas" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "La disponibilidad cambió",
  );
  await waitFor(() =>
    expect(calls.filter((c) => c.url.endsWith("/delete-preview"))).toHaveLength(
      2,
    ),
  );
  expect(saved).not.toHaveBeenCalled();
  expect(closed).not.toHaveBeenCalled();
  expect(screen.getByRole("checkbox")).not.toBeChecked();
});
it("shows original codes, dates, amounts and rebuilt capacity without restoring on open", async () => {
  mount("restore");
  expect(
    await screen.findByText("ORIGINAL-403 · Ejecutiva"),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/10\/03\/2031.*12\/03\/2031.*166\.000/),
  ).toBeInTheDocument();
  expect(screen.getByText(/crear 4 cupo/)).toBeInTheDocument();
  expect(screen.getByText(/2 asignaciones activas/)).toBeInTheDocument();
  expect(writes()).toEqual([]);
  await userEvent.click(screen.getByRole("button", { name: "Volver" }));
  expect(writes()).toEqual([]);
  expect(closed).toHaveBeenCalledOnce();
});
it("rechecks an explicit room change and submits only the reviewed restoration", async () => {
  mount("restore");
  await screen.findByText("ORIGINAL-403 · Ejecutiva");
  await userEvent.type(
    screen.getByLabelText("Motivo de restauración"),
    "Eliminación accidental",
  );
  await userEvent.click(screen.getByRole("checkbox"));
  await userEvent.selectOptions(screen.getByRole("combobox"), "room2");
  await waitFor(() => expect(screen.getByRole("checkbox")).not.toBeChecked());
  await waitFor(() =>
    expect(screen.queryByRole("status")).not.toBeInTheDocument(),
  );
  expect(writes()).toEqual([]);
  await userEvent.click(screen.getByRole("checkbox"));
  await userEvent.click(
    screen.getByRole("button", { name: "Restaurar 1 reserva(s)" }),
  );
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(writes()).toEqual([
    {
      url: "/api/groups/group1/restore-reservations",
      method: "POST",
      body: {
        reservationIds: ["r1"],
        roomReassignments: { r1: "room2" },
        fingerprint: "c".repeat(64),
        reason: "Eliminación accidental",
        confirmed: true,
      },
    },
  ]);
});
it("prevents restoring a blocked room and preserves the operator's review on error", async () => {
  blocked = true;
  mount("restore");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "La habitación ya no está disponible",
  );
  await userEvent.type(
    screen.getByLabelText("Motivo de restauración"),
    "Eliminación accidental",
  );
  expect(screen.getByRole("checkbox")).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Restaurar 1 reserva(s)" }),
  ).toBeDisabled();
  expect(writes()).toEqual([]);
});
it("refetches after restoration failure without closing or retrying the mutation automatically", async () => {
  failSave = true;
  mount("restore");
  await screen.findByText("ORIGINAL-403 · Ejecutiva");
  await userEvent.type(
    screen.getByLabelText("Motivo de restauración"),
    "Eliminación accidental",
  );
  await userEvent.click(screen.getByRole("checkbox"));
  await userEvent.click(
    screen.getByRole("button", { name: "Restaurar 1 reserva(s)" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "La disponibilidad cambió",
  );
  await waitFor(() =>
    expect(
      calls.filter((c) => c.url.endsWith("/restore-preview")),
    ).toHaveLength(2),
  );
  expect(writes()).toHaveLength(1);
  expect(saved).not.toHaveBeenCalled();
  expect(closed).not.toHaveBeenCalled();
  expect(screen.getByRole("checkbox")).not.toBeChecked();
});

it("reviews and releases exactly one unused slot without invoking block deletion", async () => {
  render(
    <QueryClientProvider client={queryClient}>
      <GroupSlotReleaseDialog
        blockId="block1"
        onClose={closed}
        onReleased={saved}
      />
    </QueryClientProvider>,
  );
  expect(await screen.findByText(/8 → 7/)).toBeInTheDocument();
  const button = screen.getByRole("button", { name: "Liberar 1 cupo" });
  expect(button).toBeDisabled();
  const user = userEvent.setup();
  await user.type(
    screen.getByLabelText("Motivo de liberación"),
    "Reducir un cupo sobrante",
  );
  await user.click(screen.getByRole("checkbox"));
  await user.click(button);
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  const writes = calls.filter((c) => c.method !== "GET");
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({
    url: "/api/group-blocks/block1/release-slot",
    method: "POST",
    body: {
      confirmed: true,
      reason: "Reducir un cupo sobrante",
      fingerprint: "a".repeat(64),
    },
  });
});
it("keeps a linked reservation protected and never submits a quota change", async () => {
  blocked = true;
  render(
    <QueryClientProvider client={queryClient}>
      <GroupSlotReleaseDialog
        blockId="block1"
        onClose={closed}
        onReleased={saved}
      />
    </QueryClientProvider>,
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "reserva vinculada",
  );
  expect(screen.getByRole("button", { name: "Liberar 1 cupo" })).toBeDisabled();
  expect(calls.every((c) => c.method === "GET")).toBe(true);
});
