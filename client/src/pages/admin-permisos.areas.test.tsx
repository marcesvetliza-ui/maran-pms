import {render, screen, fireEvent, waitFor, cleanup, within} from "@testing-library/react";
import {QueryClientProvider} from "@tanstack/react-query";
import {beforeEach, afterEach, it, expect, vi} from "vitest";
import {queryClient} from "@/lib/queryClient";
import AdminPermisosPage from "./admin-permisos";
import {organizePermissions} from "@/lib/permission-presentation";
const {request} = vi.hoisted(() => ({request:vi.fn()}));
vi.mock("@/lib/queryClient", async () => ({...await vi.importActual<object>("@/lib/queryClient"), apiRequest:request}));
const catalog = [
  {resourceKey:"api:inventory:operate",label:"Operar stock",section:"API — Inventario"},
  {resourceKey:"sidebar:/inventory",label:"Inventario",section:"Operaciones"},
  {resourceKey:"sidebar:/reservations",label:"Reservas",section:"PMS — Recepción"},
  {resourceKey:"reservations:edit-accommodation",label:"Edición de folios",section:"API — Reservas"},
  {resourceKey:"api:ota:config",label:"Configurar conexiones",section:"Canales OTAs"},
];
function setup(extra: object = {}) {
  const state = {roles:["admin","reception","custom_new"],roleLabels:{custom_new:"Equipo nuevo"},catalog,
    grants:[{role:"reception",resourceKey:"sidebar:/reservations"}],...extra};
  vi.stubGlobal("fetch",vi.fn(async () => Response.json(state)));
  const client = queryClient;
  const view = render(<QueryClientProvider client={client}><AdminPermisosPage/></QueryClientProvider>);
  return {state,client,view};
}
beforeEach(() => {queryClient.clear(); localStorage.clear(); vi.clearAllMocks(); request.mockResolvedValue(new Response(null,{status:204}));});
afterEach(() => {cleanup(); vi.unstubAllGlobals();});
it("starts collapsed with Reception selected, groups its API actions, and browsing sends no writes", async () => {
  setup();
  expect(await screen.findByLabelText("Mostrar rol")).toHaveValue("reception");
  const area = screen.getByRole("button",{name:/Recepción y reservas/});
  expect(area).toHaveAttribute("aria-expanded","false");
  expect(screen.queryByTestId("row-permiso-sidebar:/reservations")).not.toBeInTheDocument();
  fireEvent.click(area);
  expect(screen.getByTestId("row-permiso-reservations:edit-accommodation")).toBeVisible();
  expect(screen.queryByTestId("checkbox-permiso-admin-sidebar:/reservations")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"Plegar todo"}));
  expect(area).toHaveAttribute("aria-expanded","false");
  expect(request).not.toHaveBeenCalled();
});
it("searches without accents, opens matches and filters enabled permissions for the selected role", async () => {
  setup(); await screen.findByLabelText("Mostrar rol");
  fireEvent.change(screen.getByLabelText("Buscar permiso"),{target:{value:"edicion"}});
  expect(screen.getByTestId("row-permiso-reservations:edit-accommodation")).toBeVisible();
  expect(screen.queryByRole("button",{name:/Inventario/})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:/Recepción y reservas/}));
  expect(screen.queryByTestId("row-permiso-reservations:edit-accommodation")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Buscar permiso")).toHaveValue("edicion");
  fireEvent.click(screen.getByRole("button",{name:"Expandir todo"}));
  expect(screen.getByTestId("row-permiso-reservations:edit-accommodation")).toBeVisible();
  fireEvent.change(screen.getByLabelText("Buscar permiso"),{target:{value:""}});
  fireEvent.change(screen.getByLabelText("Estado del permiso"),{target:{value:"enabled"}});
  expect(screen.getByTestId("row-permiso-sidebar:/reservations")).toBeVisible();
  expect(screen.queryByTestId("row-permiso-reservations:edit-accommodation")).not.toBeInTheDocument();
});
it("keeps catalog keys exactly once with stable business order, including future areas", () => {
  const future={resourceKey:"future:x",label:"Nuevo",section:"Área futura"};
  const areas=organizePermissions([...catalog,future]);
  expect(areas.map(a=>a.name)).toEqual(["Recepción y reservas","Canales OTAs","Inventario","Área futura"]);
  expect(organizePermissions([...catalog].reverse())).toEqual(organizePermissions(catalog));
  expect(areas.flatMap(a=>a.items.map(i=>i.resourceKey)).sort()).toEqual([...catalog,future].map(i=>i.resourceKey).sort());
});
it("preserves fixed admin and custom-role restrictions in comparison mode", async () => {
  setup({catalog:[...catalog,{resourceKey:"api:admin:users",label:"Gestionar usuarios",section:"API — Administración"}]});await screen.findByLabelText("Mostrar rol");
  fireEvent.change(screen.getByLabelText("Mostrar rol"),{target:{value:""}});
  fireEvent.click(screen.getByRole("button",{name:"Expandir todo"}));
  expect(screen.getByTestId("checkbox-permiso-admin-api:ota:config")).toBeDisabled();
  expect(screen.getByTestId("checkbox-permiso-admin-api:ota:config")).toHaveAttribute("data-state","checked");
  expect(screen.getByTestId("checkbox-permiso-custom_new-api:admin:users")).toBeDisabled();
});
it("remembers expanded areas and restores them without changing grants", async () => {
  const {view}=setup();await screen.findByLabelText("Mostrar rol");
  fireEvent.click(screen.getByRole("button",{name:/Inventario/}));
  view.unmount();setup();
  expect(await screen.findByRole("button",{name:/Inventario/})).toHaveAttribute("aria-expanded","true");
  expect(request).not.toHaveBeenCalled();
});
it("reports failed saves, retains the previous grant and lets the user retry", async () => {
  request.mockRejectedValueOnce(new Error("Sin conexión"));
  setup();await screen.findByLabelText("Mostrar rol");
  fireEvent.click(screen.getByRole("button",{name:/Recepción y reservas/}));
  const row=screen.getByTestId("row-permiso-sidebar:/reservations");
  const checkbox=within(row).getByRole("checkbox");
  fireEvent.click(checkbox);
  expect(await within(row).findByText("No se guardó. Reintentá.")).toBeVisible();
  expect(checkbox).toHaveAttribute("data-state","checked");
  fireEvent.click(checkbox);
  expect(await within(row).findByText("Guardado")).toBeVisible();
  await waitFor(()=>expect(request).toHaveBeenCalledWith("POST","/api/admin/role-permissions/revoke",{role:"reception",resourceKey:"sidebar:/reservations"}));
});
