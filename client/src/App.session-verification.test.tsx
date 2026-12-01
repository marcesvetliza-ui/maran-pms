import React, { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/app-sidebar", () => ({ AppSidebar: () => {
  const auth = useAuth();
  return <aside><span>{auth.user?.username}</span><button onClick={auth.logout}>Salir del sistema</button></aside>;
} }));
vi.mock("@/pages/reservations", () => ({ default: function Reservations() {
  const [value, setValue] = useState("");
  const [open, setOpen] = useState(true);
  return <Dialog open={open} onOpenChange={setOpen}><DialogContent><DialogTitle>Nueva reserva</DialogTitle><DialogDescription>Datos pendientes de guardar.</DialogDescription>
    <input aria-label="Reserva sin guardar" value={value} onChange={event => setValue(event.target.value)} />
  </DialogContent></Dialog>;
} }));
vi.mock("@/components/help-chat", () => ({ default: () => null }));
vi.mock("@/components/group-fiscal-collection-watcher", () => ({ default: () => null }));
vi.mock("@/pages/group-detail", () => ({ default: function GroupDetail() {
  return <GroupBlocksTable group={{
    id: "session-navigation", checkInDate: "2026-12-02", checkOutDate: "2026-12-03",
    blocks: [{ id: "premium-block", roomTypeId: "premium", quantity: 1,
      roomType: { name: "Premium", code: "PREM" } }],
    reservations: [{ id: "reservation-401", groupBlockId: "premium-block", roomTypeId: "premium",
      checkInDate: "2026-12-02", checkOutDate: "2026-12-03", status: "confirmed",
      guest: { codigo: "GROUP-session-navigation" }, room: { roomNumber: "401" } }],
  } as any} onAssign={vi.fn()} onDelete={vi.fn()} onSaved={vi.fn()} />;
} }));
import App, { useAuth } from "./App";
import { GroupBlocksTable } from "./components/group-blocks-table";
import { apiRequest, queryClient } from "./lib/queryClient";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./components/ui/dialog";

const identity = { id: "session-a", username: "synthetic-a", role: "comercial", fullName: "Synthetic A" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
class Channel {
  static instances = new Set<Channel>();
  listeners = new Set<(event: MessageEvent) => void>();
  constructor(_name: string) { Channel.instances.add(this); }
  addEventListener(_event: string, listener: (event: MessageEvent) => void) { this.listeners.add(listener); }
  removeEventListener(_event: string, listener: (event: MessageEvent) => void) { this.listeners.delete(listener); }
  close() { Channel.instances.delete(this); }
  postMessage(data: unknown) { for (const instance of Channel.instances) if (instance !== this) instance.receive(data); }
  receive(data: unknown) { for (const listener of this.listeners) listener(new MessageEvent("message", { data })); }
  static emit(data: unknown) { for (const instance of Channel.instances) instance.receive(data); }
}
function install(me: () => Promise<Response>, logout: () => Promise<Response> = async () => json({}), permissions: () => Promise<Response> = async () => json({ role: identity.role, resourceKeys: ["sidebar:/reservations"] })) {
  const fetch = vi.fn(async (url: any, options?: RequestInit) => {
    if (String(url) === "/api/auth/me") return me();
    if (String(url) === "/api/auth/logout") return logout();
    if (String(url) === "/api/permissions/mine") return permissions();
    return json([]);
  });
  vi.stubGlobal("fetch", fetch); return fetch;
}
beforeEach(() => {
  history.replaceState({}, "", "/reservations");
  sessionStorage.setItem("maranTabActive", "1"); localStorage.setItem("maranPosId", "test-pos");
  vi.stubGlobal("BroadcastChannel", Channel);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => { cleanup(); queryClient.clear(); localStorage.clear(); vi.unstubAllGlobals(); Channel.instances.clear(); });

describe("authentication handling in the mounted application", () => {
  it.each(["click", "keyboard"])("opens a group room in the current session via %s, preserving the user and point of sale", async method => {
    history.replaceState({}, "", "/groups/session-navigation");
    localStorage.setItem("maranPosNumero", "21");
    localStorage.setItem("maranPosNombre", "Recepción");
    const open = vi.fn();
    vi.stubGlobal("open", open);
    const fetch = install(async () => json(identity));
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole("button", { name: "Habitaciones y pasajeros del bloque 1" }));
    const link = screen.getByRole("link", { name: "Hab. 401 · Sin pasajero" });
    expect(link).not.toHaveAttribute("target", "_blank");
    if (method === "keyboard") {
      link.focus();
      await user.keyboard("{Enter}");
    } else {
      await user.click(link);
    }
    expect(await screen.findByLabelText("Reserva sin guardar")).toBeInTheDocument();
    expect(window.location.pathname).toBe("/reservations");
    expect(new URLSearchParams(window.location.search).get("view")).toBe("reservation-401");
    expect(screen.queryByTestId("card-login")).not.toBeInTheDocument();
    expect(screen.getByTestId("text-current-user")).toHaveTextContent(identity.fullName);
    expect(sessionStorage.getItem("maranTabActive")).toBe("1");
    expect(localStorage.getItem("maranPosId")).toBe("test-pos");
    expect(localStorage.getItem("maranPosNumero")).toBe("21");
    expect(localStorage.getItem("maranPosNombre")).toBe("Recepción");
    expect(open).not.toHaveBeenCalled();
    expect(fetch.mock.calls.filter(([url]) => url === "/api/auth/me")).toHaveLength(1);
    expect(fetch.mock.calls.some(([url, options]) => url === "/api/auth/logout" || options?.method === "POST")).toBe(false);
  });
  it("recovers an initial permissions outage without logging out or replaying any business operation", async () => {
    let reads = 0;
    const fetch = install(async () => json(identity), undefined,
      async () => ++reads === 1 ? json({}, 503) : json({ role: identity.role, resourceKeys: ["sidebar:/reservations"] }));
    render(<App />);
    expect(await screen.findByLabelText("Reserva sin guardar", {}, { timeout: 4000 })).toBeInTheDocument();
    expect(reads).toBe(2); expect(screen.queryByTestId("card-login")).not.toBeInTheDocument();
    expect(fetch.mock.calls.some(([, options]) => options?.method === "POST")).toBe(false);
  });
  it("explains a permission cooldown and automatically resumes once it ends", async () => {
    let reads = 0;
    install(async () => json(identity), undefined,
      async () => ++reads === 1 ? new Response("{}", { status: 429, headers: { "Retry-After": "6" } }) : json({ role: identity.role, resourceKeys: ["sidebar:/reservations"] }));
    render(<App />);
    expect(await screen.findByText("El servidor pidió esperar un momento. La carga se reintentará automáticamente.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reintentar carga" })).toBeDisabled();
    expect(screen.queryByLabelText("Reserva sin guardar")).not.toBeInTheDocument(); expect(reads).toBe(1);
    expect(await screen.findByLabelText("Reserva sin guardar", {}, { timeout: 8000 })).toBeInTheDocument(); expect(reads).toBe(2);
  }, 10000);
  it("shows reconnection instead of login when the server is still starting", async () => {
    let calls = 0; install(async () => ++calls === 1 ? json({}, 503) : json(identity)); render(<App />);
    expect(await screen.findByText("Reconectando con el sistema")).toBeInTheDocument();
    expect(screen.queryByTestId("card-login")).not.toBeInTheDocument(); expect(screen.queryByLabelText("Reserva sin guardar")).not.toBeInTheDocument();
    expect(await screen.findByLabelText("Reserva sin guardar", {}, { timeout: 4000 })).toBeInTheDocument();
    expect(calls).toBe(2);
  });
  it("preserves the actual mounted form through a failed background verification", async () => {
    let calls = 0; const fetch = install(async () => ++calls === 2 ? json({}, 503) : json(identity)); render(<App />);
    const input = await screen.findByLabelText("Reserva sin guardar"); fireEvent.change(input, { target: { value: "Cliente y fechas todavía sin guardar" } });
    act(() => Channel.emit({ type: "login" }));
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" }); expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    await expect(apiRequest("POST", "/api/reservations", {})).rejects.toMatchObject({ notSent: true });
    expect(input).toBeInTheDocument(); expect(input).toHaveValue("Cliente y fechas todavía sin guardar");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(), { timeout: 4000 });
    expect(screen.getByLabelText("Reserva sin guardar")).toBe(input); expect(input).toHaveValue("Cliente y fechas todavía sin guardar");
    expect(fetch.mock.calls.some(([, options]) => options?.method === "POST")).toBe(false);
  });
  it("cancels verification on manual logout and waits for logout before enabling login", async () => {
    let calls = 0, finishVerification!: (value: Response) => void, finishLogout!: (value: Response) => void;
    install(async () => ++calls === 1 ? json(identity) : new Promise<Response>(resolve => { finishVerification = resolve; }),
      () => new Promise<Response>(resolve => { finishLogout = resolve; })); render(<App />);
    await screen.findByLabelText("Reserva sin guardar"); act(() => Channel.emit({ type: "login" })); await screen.findByRole("alertdialog");
    fireEvent.click(screen.getByRole("button", { name: "Cerrar sesión" }));
    expect(await screen.findByText("Cerrando sesión…")).toBeInTheDocument(); expect(screen.queryByTestId("card-login")).not.toBeInTheDocument();
    await act(async () => { finishVerification(json(identity)); });
    expect(screen.getByText("Cerrando sesión…")).toBeInTheDocument();
    await act(async () => { finishLogout(json({})); });
    expect(await screen.findByTestId("card-login")).toBeInTheDocument(); expect(screen.queryByLabelText("Reserva sin guardar")).not.toBeInTheDocument();
    expect(calls).toBe(2);
  });
});
