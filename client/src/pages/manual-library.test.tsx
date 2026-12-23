import { fireEvent, render, screen, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MANUAL_TOPICS } from "@shared/manual-library";
import { MARAN_MANUAL_TOPICS } from "@shared/maran-manual-library";
const state = vi.hoisted(() => ({ topics: [] as any[], error: null as any }));
vi.mock("@tanstack/react-query", () => ({ useQuery: () => ({ data: state.topics, isLoading: false, error: state.error, refetch: vi.fn() }) }));
import ManualLibraryPage from "./manual-library";
afterEach(() => { cleanup(); state.error = null; });
describe("manual library", () => {
  it("searches accents and keywords, opens the reader and keeps download links", () => {
    state.topics = MANUAL_TOPICS.filter(t => !t.restricted);
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    render(<ManualLibraryPage />);
    expect(screen.getByText("16 temas disponibles. La búsqueda incluye títulos y palabras clave.")).toBeInTheDocument();
    expect(screen.queryByText("Técnica y contingencias")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Buscar manuales"), { target: { value: "recepcion" } });
    expect(screen.getByText("Recepción")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Buscar manuales"), { target: { value: "camaje" } });
    expect(screen.getByText("Housekeeping")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Guía rápida · 3 pág." }));
    expect(screen.getByTitle("Housekeeping · Guía rápida")).toHaveAttribute("src", "/api/manuals/10-housekeeping/guia-rapida");
    expect(screen.getByRole("link", { name: "Descargar" })).toHaveAttribute("href", "/api/manuals/10-housekeeping/guia-rapida?download=1");
    fireEvent.click(screen.getByLabelText("Cerrar lector"));
    expect(screen.queryByTitle("Housekeeping · Guía rápida")).not.toBeInTheDocument();
  });
  it("shows an actionable load error", () => {
    state.topics = []; state.error = new Error("offline");
    render(<ManualLibraryPage />);
    expect(screen.getByRole("alert")).toHaveTextContent("No se pudo cargar");
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeInTheDocument();
  });
  it("shows the Maran edition and opens its guide and coordination sheet", () => {
    state.topics = MARAN_MANUAL_TOPICS.filter(topic => !topic.restricted).map(topic => ({
      ...topic, documents: topic.documents.map(document => ({ ...document, url: `/api/manuals/files/${document.asset}` })),
    }));
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    render(<ManualLibraryPage />);
    expect(screen.getByText("Edición Maran 1.0 · 23/12/2026.")).toBeInTheDocument();
    expect(screen.queryByText(/Borradores en revisión · Edición 1/)).not.toBeInTheDocument();
    expect(screen.getByText(/capturas de la demo Xenia PMS/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Buscar manuales"), { target: { value: "recepcion" } });
    expect(screen.getByText("Recepción y Reservas")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Guía rápida · 2 pág." }));
    expect(screen.getByTitle("Recepción y Reservas · Guía rápida")).toHaveAttribute("src", "/api/manuals/files/por-area/recepcion-reservas/Maran_PMS_Recepcion_y_Reservas_Guia_Rapida.pdf");
    fireEvent.click(screen.getByRole("button", { name: "Traslado con pendientes · 1 pág." }));
    expect(screen.getByRole("link", { name: "Descargar" })).toHaveAttribute("href", "/api/manuals/files/por-area/recepcion-reservas/Maran_PMS_Ficha_Traslado_con_Pendientes.pdf?download=1");
    expect(screen.queryByText("Usuarios y permisos")).not.toBeInTheDocument();
  });
  it("uses the current authorized catalog when a document is revoked", () => {
    state.topics = MANUAL_TOPICS;
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    const view = render(<ManualLibraryPage />);
    fireEvent.change(screen.getByLabelText("Buscar manuales"), { target: { value: "contingencias" } });
    fireEvent.click(screen.getByRole("button", { name: "Manual completo · 18 pág." }));
    expect(screen.getByTitle("Técnica y contingencias · Manual completo")).toBeInTheDocument();
    state.topics = MANUAL_TOPICS.filter(topic => !topic.restricted);
    view.rerender(<ManualLibraryPage />);
    expect(screen.queryByRole("region", { name: "Lector de documentos" })).not.toBeInTheDocument();
    expect(screen.queryByTitle("Técnica y contingencias · Manual completo")).not.toBeInTheDocument();
  });
});
