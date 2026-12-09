import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { queryClient } from "@/lib/queryClient";

/**
 * Los artículos pueden repetirse en renglones independientes, como en la
 * factura del proveedor. Se conservan los filtros de artículos comprables
 * y el desbloqueo deliberado de la alícuota de IVA por renglón.
 */

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: vi.fn(), toasts: [], dismiss: vi.fn() }),
}));

const { InvoiceDialog } = await import("./purchase-invoices");

const SUPPLIERS = [
  { id: 1, razonSocial: "Proveedor SA", cuit: "30-11111111-1", condicionIva: "Responsable Inscripto" },
];
const ACCOUNTS: any[] = [];
const CATEGORIES: any[] = [];
const EXISTING_ITEMS = [
  { id: "raw-beef", name: "Bife materia prima", isActive: "true", itemKind: "materia_prima", purchaseEnabled: true, currentStock: "0", unit: "kg" },
  { id: "dish-beef", name: "Bife plato interno", isActive: "true", itemKind: "plato", purchaseEnabled: true },
  { id: "inactive-beef", name: "Bife inactivo", isActive: "false", itemKind: "materia_prima", purchaseEnabled: true },
  { id: "blocked-beef", name: "Bife no comprar", isActive: "true", itemKind: "materia_prima", purchaseEnabled: false },
  { id: "item-1", name: "Aceite de Oliva", currentStock: "5", unit: "unidad", ivaRate: "10.5" },
  { id: "item-2", name: "Vino Reserva", currentStock: "3", unit: "unidad", ivaRate: "21" },
  { id: "item-3", name: "Artículo Sin IVA Cargado", currentStock: "0", unit: "unidad" },
];

function buildFetchMock() {
  return vi.fn(async (url: string) => {
    if (url.includes("/api/inventory/categories")) {
      return new Response(JSON.stringify(CATEGORIES), { status: 200 });
    }
    if (url.includes("/api/inventory/warehouses")) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (url.includes("/api/inventory/items")) {
      return new Response(JSON.stringify(EXISTING_ITEMS), { status: 200 });
    }
    return new Response(JSON.stringify([]), { status: 200 });
  });
}

function renderDialog() {
  return render(
    <QueryClientProvider client={queryClient}>
      <InvoiceDialog open onClose={vi.fn()} suppliers={SUPPLIERS as any} accounts={ACCOUNTS as any} embedded unifiedLayout />
    </QueryClientProvider>,
  );
}

async function addItemRow(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByTestId("btn-add-inv-item"));
}

async function selectItemOnRow(user: ReturnType<typeof userEvent.setup>, name: string, rowIndex: number) {
  await user.click(await screen.findByTestId(`select-existing-item-${rowIndex}`));
  await user.click(await screen.findByRole("option", { name: new RegExp(name) }));
}

describe("InvoiceDialog — permite repetir artículos en renglones independientes", () => {
  beforeEach(() => {
    queryClient.clear();
    vi.stubGlobal("fetch", buildFetchMock());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("ofrece artículos activos comprables incluso sin stock, y oculta platos, inactivos y no comprar", async () => {
    const user = userEvent.setup();
    renderDialog();
    await addItemRow(user);
    await user.click(await screen.findByTestId("select-existing-item-0"));
    expect(await screen.findByText("Bife materia prima")).toBeInTheDocument();
    expect(screen.queryByText("Bife plato interno")).not.toBeInTheDocument();
    expect(screen.queryByText("Bife inactivo")).not.toBeInTheDocument();
    expect(screen.queryByText("Bife no comprar")).not.toBeInTheDocument();
    expect(screen.getByText("Aceite de Oliva")).toBeInTheDocument();
    await user.click(screen.getByText("Bife materia prima"));
    expect(screen.getByText("Seleccionado:")).toBeInTheDocument();
  });

  it("conserva cantidades y costos separados al elegir el mismo artículo dos veces", async () => {
    const user = userEvent.setup();
    renderDialog();
    await addItemRow(user);
    await selectItemOnRow(user, "Aceite de Oliva", 0);
    await user.clear(screen.getByTestId("input-inv-qty-0"));
    await user.type(screen.getByTestId("input-inv-qty-0"), "2");
    await user.clear(screen.getByTestId("input-inv-cost-0"));
    await user.type(screen.getByTestId("input-inv-cost-0"), "100");
    await addItemRow(user);
    await selectItemOnRow(user, "Aceite de Oliva", 1);
    await user.clear(screen.getByTestId("input-inv-qty-1"));
    await user.type(screen.getByTestId("input-inv-qty-1"), "3");
    await user.clear(screen.getByTestId("input-inv-cost-1"));
    await user.type(screen.getByTestId("input-inv-cost-1"), "80");
    expect(screen.getByTestId("input-inv-qty-0")).toHaveValue(2);
    expect(screen.getByTestId("input-inv-cost-0")).toHaveValue(100);
    expect(screen.getByTestId("input-inv-qty-1")).toHaveValue(3);
    expect(screen.getByTestId("input-inv-cost-1")).toHaveValue(80);
    await user.click(screen.getByTestId("btn-remove-inv-0"));
    expect(screen.getByTestId("select-existing-item-0")).toHaveTextContent("Aceite de Oliva");
    expect(screen.getByTestId("input-inv-qty-0")).toHaveValue(3);
    expect(screen.getByTestId("input-inv-cost-0")).toHaveValue(80);
  });

  it("permite reabrir el artículo del propio renglón", async () => {
    const user = userEvent.setup();
    renderDialog();

    await addItemRow(user);
    await selectItemOnRow(user, "Aceite de Oliva", 0);

    await user.click(screen.getByTestId("select-existing-item-0"));
    await screen.findByText("Vino Reserva");
    // Reabrir el mismo renglón: "Aceite de Oliva" aparece dos veces (el
    // trigger que ya lo muestra elegido + la opción dentro de su propia
    // lista, que no debe excluirse a sí misma).
    expect(screen.getAllByText("Aceite de Oliva")).toHaveLength(2);
  });

  it("permite elegir un artículo después de eliminar otro renglón", async () => {
    const user = userEvent.setup();
    renderDialog();

    await addItemRow(user);
    await selectItemOnRow(user, "Aceite de Oliva", 0);
    await addItemRow(user);

    await user.click(screen.getByTestId("btn-remove-inv-0"));

    await user.click(await screen.findByTestId("select-existing-item-0"));
    expect(await screen.findByText("Aceite de Oliva")).toBeInTheDocument();
  });
});

describe("InvoiceDialog — la alícuota del artículo arranca bloqueada", () => {
  beforeEach(() => {
    queryClient.clear();
    vi.stubGlobal("fetch", buildFetchMock());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("queda deshabilitada al elegir un artículo con IVA configurado", async () => {
    const user = userEvent.setup();
    renderDialog();

    await addItemRow(user);
    await selectItemOnRow(user, "Aceite de Oliva", 0);

    expect(screen.getByTestId("select-inv-vat-0")).toBeDisabled();
    expect(screen.getByTestId("btn-unlock-vat-0")).toBeInTheDocument();
  });

  it("un clic en \"¿es distinta?\" la habilita para ese renglón puntual", async () => {
    const user = userEvent.setup();
    renderDialog();

    await addItemRow(user);
    await selectItemOnRow(user, "Aceite de Oliva", 0);

    await user.click(screen.getByTestId("btn-unlock-vat-0"));
    expect(screen.getByTestId("select-inv-vat-0")).not.toBeDisabled();

    await user.click(screen.getByTestId("select-inv-vat-0"));
    await user.click(await screen.findByRole("option", { name: "27%" }));
    expect(screen.getByTestId("select-inv-vat-0")).toHaveTextContent("27%");
  });

  it("no queda bloqueada para un artículo sin IVA configurado", async () => {
    const user = userEvent.setup();
    renderDialog();

    await addItemRow(user);
    await selectItemOnRow(user, "Artículo Sin IVA Cargado", 0);

    expect(screen.getByTestId("select-inv-vat-0")).not.toBeDisabled();
    expect(screen.queryByTestId("btn-unlock-vat-0")).not.toBeInTheDocument();
  });
});

describe("InvoiceDialog — \"IVA desagregado por alícuota\" solo con más de una alícuota", () => {
  beforeEach(() => {
    queryClient.clear();
    vi.stubGlobal("fetch", buildFetchMock());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("no se muestra con una sola alícuota — repetiría lo que ya dice esa misma línea", async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.type(screen.getByTestId("input-neto-line-0"), "1000");

    expect(screen.queryByText("IVA desagregado por alícuota")).not.toBeInTheDocument();
  });

  it("se muestra al combinar dos alícuotas distintas en el mismo comprobante", async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.type(screen.getByTestId("input-neto-line-0"), "1000");

    await user.click(screen.getByTestId("btn-add-neto-line"));
    await user.type(screen.getByTestId("input-neto-line-1"), "500");
    await user.click(screen.getByTestId("select-alicuota-line-1"));
    await user.click(await screen.findByRole("option", { name: "10.5%" }));

    expect(await screen.findByText("IVA desagregado por alícuota")).toBeInTheDocument();
  });
});
