import express from "express";
import * as http from "node:http";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MANUAL_TOPICS } from "../../shared/manual-library";
import { MARAN_MANUAL_TOPICS } from "../../shared/maran-manual-library";

const grants = vi.hoisted(() => ({ restricted: true }));
vi.mock("../auth", () => ({ requireAuth: (req: any, res: any, next: any) => req.user ? next() : res.status(401).end() }));
vi.mock("../permissions", () => ({ hasPermission: (role: string, key: string) => grants.restricted && role === "admin" && key === "api:manuals:restricted" }));
import { registerManualLibraryRoutes } from "../routes/manual-library";

let server: http.Server;
afterEach(async () => {
  if (server) await new Promise<void>(resolve => server.close(() => resolve()));
  grants.restricted = true;
  vi.unstubAllEnvs();
});
async function start(role?: string) {
  const app = express();
  app.use((req, _res, next) => { if (role) req.user = { role } as any; next(); });
  registerManualLibraryRoutes(app);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as any).port}`;
}

describe("manual library authorization and packaging", () => {
  it("keeps the original Xenia catalog intact", () => {
    expect(MANUAL_TOPICS).toHaveLength(18);
    expect(MANUAL_TOPICS.flatMap(t => t.documents)).toHaveLength(36);
    expect(MANUAL_TOPICS.flatMap(t => t.documents).reduce((n, d) => n + d.pages, 0)).toBe(405);
  });
  it("requires a session for catalog and direct files", async () => {
    const base = await start();
    expect((await fetch(`${base}/api/manuals`)).status).toBe(401);
    expect((await fetch(`${base}/api/manuals/01-primeros-pasos/manual`)).status).toBe(401);
    expect((await fetch(`${base}/api/manuals/files/${MARAN_MANUAL_TOPICS[0].documents[0].asset}`)).status).toBe(401);
  });
  it("hides restricted topics and blocks direct reading, download and ranges", async () => {
    const base = await start("reception");
    const catalog = await fetch(`${base}/api/manuals`);
    expect(catalog.headers.get("cache-control")).toBe("private, no-store");
    const visible = await catalog.json();
    expect(visible).toHaveLength(15);
    expect(visible.some((topic: any) => topic.id === "02-recepcion" && topic.updatedAt === "2026-12-23")).toBe(true);
    for (const topic of ["17-configuracion", "00-biblioteca"]) {
      for (const suffix of ["", "?download=1"]) {
        expect((await fetch(`${base}/api/manuals/${topic}/manual${suffix}`, { headers: { Range: "bytes=0-9" } })).status).toBe(403);
        const asset = MARAN_MANUAL_TOPICS.find(item => item.id === topic)!.documents.find(document => document.kind === "manual")!.asset;
        expect((await fetch(`${base}/api/manuals/files/${asset}${suffix}`, { headers: { Range: "bytes=0-9" } })).status).toBe(403);
      }
    }
  });
  it("serves the 35 original Drive PDFs with authentication, downloads and byte ranges", async () => {
    const base = await start("admin");
    const catalog = await (await fetch(`${base}/api/manuals`)).json();
    expect(catalog).toHaveLength(17);
    const documents = catalog.flatMap((topic: any) => topic.documents);
    expect(documents).toHaveLength(35);
    const manifest = JSON.parse(await readFile("server/assets/manual-library-maran/manifest.json", "utf8"));
    for (const doc of documents) {
      const response = await fetch(`${base}${doc.url}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("application/pdf");
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      const bytes = Buffer.from(await response.arrayBuffer());
      expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
      const original = manifest.files.find((file: any) => doc.url.endsWith(`/${file.file}`));
      expect(original).toBeDefined();
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(original.sha256);
    }
    const download = await fetch(`${base}/api/manuals/02-recepcion/manual?download=1`);
    expect(download.headers.get("content-disposition")).toContain("attachment;");
    expect(download.url).toContain("/api/manuals/files/por-area/recepcion-reservas/");
    await download.arrayBuffer();
    const range = await fetch(`${base}${documents[0].url}`, { headers: { Range: "bytes=0-4" } });
    expect(range.status).toBe(206);
    expect(await range.text()).toBe("%PDF-");
  });
  it("resolves PDF links between areas without exposing restricted chapters", async () => {
    const base = await start("reception");
    const reception = MARAN_MANUAL_TOPICS[0].documents[0].asset;
    const linked = new URL("../hospitalidad/Maran_PMS_Hospitalidad_Manual_Operativo.pdf", `${base}/api/manuals/files/${reception}`);
    const response = await fetch(linked);
    expect(response.status).toBe(200);
    await response.arrayBuffer();
    const restricted = new URL("../usuarios-permisos/Maran_PMS_Usuarios_y_Permisos_Manual_Operativo.pdf", linked);
    expect((await fetch(restricted)).status).toBe(403);
  });
  it("rechecks restricted permissions on subsequent reads and range requests", async () => {
    const base = await start("admin");
    const file = MARAN_MANUAL_TOPICS.find(topic => topic.id === "17-configuracion")!.documents[0].asset;
    const response = await fetch(`${base}/api/manuals/files/${file}`);
    expect(response.status).toBe(200);
    await response.arrayBuffer();
    grants.restricted = false;
    expect((await fetch(`${base}/api/manuals/files/${file}?download=1`, { headers: { Range: "bytes=0-4" } })).status).toBe(403);
    expect((await (await fetch(`${base}/api/manuals`)).json()).some((topic: any) => topic.id === "17-configuracion")).toBe(false);
  });
  it("keeps Xenia serving its previous catalog and PDFs", async () => {
    vi.stubEnv("XENIA_PMS_MODE", "qa");
    const base = await start("admin");
    expect(await (await fetch(`${base}/api/manuals`)).json()).toEqual(MANUAL_TOPICS);
    const response = await fetch(`${base}/api/manuals/18-tecnica/manual`, { headers: { Range: "bytes=0-4" } });
    expect(response.status).toBe(206);
    expect(await response.text()).toBe("%PDF-");
    expect((await fetch(`${base}/api/manuals/files/${MARAN_MANUAL_TOPICS[0].documents[0].asset}`)).status).toBe(404);
  });
  it("rejects unlisted documents and paths", async () => {
    const base = await start("admin");
    for (const route of ["01-primeros-pasos/other", "unknown/manual", "%2e%2e/manual", "files/manifest.json", "files/../../package.json", "files/por-area/caja/other.pdf"]) {
      expect((await fetch(`${base}/api/manuals/${route}`)).status).toBe(404);
    }
  });
});
