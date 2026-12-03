import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { feCAESolicitar } from "../billing/wsfevClient";
import { authorizationFixture } from "./helpers/wsfeConsultationFixture";
import { resolveCondicionIvaReceptorId } from "../billing/fiscalDocument";

/**
 * RG 5616 (en vigencia): ARCA rechaza FECAESolicitar sin
 * CondicionIVAReceptorId ("Campo Condicion Frente al IVA del receptor es
 * obligatorio..."). wsfevClient.ts armaba el XML con clienteCondicionIva en
 * el tipo pero nunca lo volcaba en el request — faltaba el tag.
 */

import {initAppEnv,resetAppEnvForTests} from "../app-env";
const originalFetch = global.fetch;
beforeEach(()=>initAppEnv({APP_ENV:"production",NODE_ENV:"production"}));

afterEach(() => {
  resetAppEnvForTests();
  global.fetch = originalFetch;
  vi.restoreAllMocks();
});

function mockArcaSuccess() {
  global.fetch = vi.fn(async (_url: unknown, options?: RequestInit) => {
    const body = String(options?.body);
    const value = (tag: string) => Number(body.match(new RegExp(`<ar:${tag}>([0-9]+)</ar:${tag}>`))?.[1]);
    return new Response(authorizationFixture(value("PtoVta"), value("CbteDesde"), "", "20260930", value("CbteTipo")), { status: 200 });
  }) as any;
}

const baseRequest = {
  tipo: "FB",
  puntoVenta: 1,
  numero: 15,
  cuitEmisor: "30-12345678-9",
  token: "token",
  sign: "sign",
  montoTotal: 100,
  montoNeto: 100,
  montoNeto21: 0,
  montoNeto105: 0,
  montoIva21: 0,
  montoIva105: 0,
  montoExento: 0,
  montoNoGravado: 100,
  clienteCondicionIva: "Consumidor Final",
  fecha: "20260901",
};

describe("resolveCondicionIvaReceptorId — mapeo a la tabla de ARCA", () => {
  it.each([
    ["Responsable Inscripto", 1],
    ["responsable_inscripto", 1],
    ["Exento", 4],
    ["exento", 4],
    ["Consumidor Final", 5],
    ["consumidor_final", 5],
    ["no_responsable", 5],
    ["Monotributista", 6],
    ["monotributo", 6],
    ["No Categorizado", 7],
    ["no_categorizado", 7],
  ])("%s -> %i", (input, expected) => {
    expect(resolveCondicionIvaReceptorId(input)).toBe(expected);
  });

  it("valores desconocidos caen a Consumidor Final (5)", () => {
    expect(resolveCondicionIvaReceptorId("")).toBe(5);
    expect(resolveCondicionIvaReceptorId(undefined)).toBe(5);
    expect(resolveCondicionIvaReceptorId("algo-raro")).toBe(5);
  });
});

describe("WSFEv1 FECAESolicitar — CondicionIVAReceptorId", () => {
  it("incluye CondicionIVAReceptorId en el request a ARCA", async () => {
    mockArcaSuccess();
    await feCAESolicitar({ ...baseRequest, clienteCondicionIva: "Consumidor Final" }, "homologacion");
    const [, request] = (global.fetch as any).mock.calls[0];
    expect(request.body as string).toContain("<ar:CondicionIVAReceptorId>5</ar:CondicionIVAReceptorId>");
  });

  it.each([
    ["30545515926", "homologacion"], ["30716219867", "homologacion"],
    ["30716944138", "homologacion"], ["30716944138", "produccion"],
  ] as const)("sends B/CUIT %s/exempt 4 in %s while retaining 21 percent accommodation VAT", async (clienteCuit, environment) => {
    mockArcaSuccess();
    await feCAESolicitar({ ...baseRequest, tipo: "FB", clienteCuit, clienteCondicionIva: "Exento", montoTotal: 121, montoNeto: 100, montoNeto21: 100, montoIva21: 21, montoNoGravado: 0 }, environment);
    const body = String((global.fetch as any).mock.calls[0][1].body);
    expect(String((global.fetch as any).mock.calls[0][0])).toContain(environment === "homologacion" ? "wswhomo.afip.gov.ar" : "servicios1.afip.gov.ar");
    expect(body).toContain("<ar:CbteTipo>6</ar:CbteTipo>");
    expect(body).toContain("<ar:CondicionIVAReceptorId>4</ar:CondicionIVAReceptorId>");
    expect(body).toContain("<ar:DocTipo>80</ar:DocTipo>");
    expect(body).toContain(`<ar:DocNro>${clienteCuit}</ar:DocNro>`);
    expect(body).toContain("<ar:ImpIVA>21.00</ar:ImpIVA>");
  });

  it("preserves an actual 10015 rejection for an exempt CUIT without retrying as an unidentified consumer", async () => {
    const rejection = authorizationFixture(1,15).replaceAll('<Resultado>A</Resultado>','<Resultado>R</Resultado>')
      .replace('<CAE>12345678901234</CAE>','').replace('<CAEFchVto>20261025</CAEFchVto>','')
      .replace('</FECAEDetResponse>','<Observaciones><Obs><Code>10015</Code><Msg>DocNro 30716944138 no se encuentra registrado en los padrones de AFIP</Msg></Obs></Observaciones></FECAEDetResponse>');
    global.fetch = vi.fn(async () => new Response(rejection,{status:200})) as any;
    await expect(feCAESolicitar({...baseRequest,clienteCuit:'30716944138',clienteCondicionIva:'Exento'},'homologacion')).rejects.toMatchObject({code:'ARCA_AUTHORIZATION_REJECTED',message:expect.stringContaining('10015')});
    expect(global.fetch).toHaveBeenCalledTimes(1);
    const body=String((global.fetch as any).mock.calls[0][1].body);
    expect(body).toContain('<ar:DocTipo>80</ar:DocTipo>');expect(body).toContain('<ar:DocNro>30716944138</ar:DocNro>');
    expect(body).toContain('<ar:CondicionIVAReceptorId>4</ar:CondicionIVAReceptorId>');
  });

  it("mapea Responsable Inscripto a 1 en una Factura A", async () => {
    mockArcaSuccess();
    await feCAESolicitar({ ...baseRequest, tipo: "FA", clienteCondicionIva: "Responsable Inscripto" }, "homologacion");
    const [, request] = (global.fetch as any).mock.calls[0];
    expect(request.body as string).toContain("<ar:CondicionIVAReceptorId>1</ar:CondicionIVAReceptorId>");
  });
});
