import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
const state = vi.hoisted(() => ({
  cfg: {} as any,
  reservation: {} as any,
  guest: {} as any,
  smtpSend: vi.fn(),
  smtpClose: vi.fn(),
}));
vi.mock("../db", () => ({
  db: {
    select: () => ({
      from: (table: any) => ({
        where: async () => {
          const { getTableName } = await import("drizzle-orm");
          const name = getTableName(table);
          return name === "email_config"
            ? [state.cfg]
            : name === "reservations"
              ? [state.reservation]
              : name === "guests"
                ? [state.guest]
                : name === "survey_tokens"
                  ? [{ completed: false }]
                  : [{ roomNumber: "506" }];
        },
      }),
    }),
  },
}));
vi.mock("../lib/smtpTransport", () => ({
  createIpv4SmtpTransport: async () => ({
    sendMail: state.smtpSend,
    close: state.smtpClose,
  }),
}));
import { sendSurveyInvitationEmail, sendBirthdayEmail } from "../email-service";
beforeEach(() => {
  vi.stubEnv("SITE_BASE_URL", "https://hotel.example.invalid/ignored-path");
  state.cfg = {
    globalEnabled: true,
    checkoutEnabled: true,
    provider: "resend",
    apiKey: "synthetic",
    fromName: "Hotel",
    fromEmail: "hotel@example.invalid",
    checkoutSubject: "Gracias {nombre_huesped}",
    checkoutBody: "Hola {nombre_huesped}",
    googleMapsUrl: null,
  };
  state.reservation = {
    id: "reservation",
    status: "checked_out",
    guestId: "guest",
    roomId: "room",
    checkInDate: "2026-11-17",
    checkOutDate: "2026-11-19",
  };
  state.guest = {
    firstName: "<script>Prueba</script>",
    lastName: "Huésped",
    email: "survey@example.invalid",
  };
  state.smtpSend.mockReset();
  state.smtpClose.mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
describe("Correo posestadía: transporte simulado, enlace público y texto seguro", () => {
  it("incluye el enlace aunque la plantilla guardada no tenga la variable y usa clave de idempotencia", async () => {
    const sender = vi
      .fn()
      .mockResolvedValue(
        new Response('{"id":"synthetic-id"}', { status: 200 }),
      );
    vi.stubGlobal("fetch", sender);
    expect(
      (
        await sendSurveyInvitationEmail(
          "reservation",
          "synthetic-token",
          "survey@example.invalid",
          "dispatch/1",
        )
      ).status,
    ).toBe("sent");
    const request = sender.mock.calls[0][1],
      message = JSON.parse(request.body);
    expect(request.headers["Idempotency-Key"]).toBe("dispatch/1");
    expect(message.text).toContain(
      "https://hotel.example.invalid/encuesta/synthetic-token",
    );
    expect(message.html).not.toContain("<script>");
    expect(message.html).toContain("&lt;script&gt;");
    expect(message.to).toEqual(["survey@example.invalid"]);
    expect(message.from).toBe("Hotel <encuestas@maran.com.ar>");
  });
  it.each(["resend", "smtp"])(
    "usa el remitente exclusivo en %s para envíos y reenvíos, conservando el remitente general",
    async (provider) => {
      state.cfg.provider = provider;
      state.cfg.smtpUser = "synthetic@example.invalid";
      state.cfg.smtpPass = "synthetic";
      state.smtpSend.mockResolvedValue({
        accepted: ["survey@example.invalid"],
        messageId: "synthetic",
      });
      const sender = vi
        .fn()
        .mockImplementation(async () => Response.json({ id: "synthetic" }));
      vi.stubGlobal("fetch", sender);
      const before = structuredClone(state.cfg);
      for (const key of ["survey/first/1", "survey/manual-resend/2"]) {
        expect(
          (
            await sendSurveyInvitationEmail(
              "reservation",
              "synthetic-token",
              "survey@example.invalid",
              key,
            )
          ).status,
        ).toBe("sent");
      }
      expect(
        (
          await sendBirthdayEmail({
            to: "birthday@example.invalid",
            subject: "Cumpleaños",
            body: "Mensaje de prueba",
            idempotencyKey: "birthday/1",
          })
        ).status,
      ).toBe("sent");
      const messages =
        provider === "smtp"
          ? state.smtpSend.mock.calls.map(([message]) => message)
          : sender.mock.calls.map(([, request]) => JSON.parse(request.body));
      expect(messages.map((message) => message.from)).toEqual([
        "Hotel <encuestas@maran.com.ar>",
        "Hotel <encuestas@maran.com.ar>",
        "Hotel <hotel@example.invalid>",
      ]);
      expect(state.cfg).toEqual(before);
      if (provider === "resend")
        expect(
          sender.mock.calls.map(
            ([, request]) => request.headers["Idempotency-Key"],
          ),
        ).toEqual(["survey/first/1", "survey/manual-resend/2", "birthday/1"]);
      else expect(state.smtpClose).toHaveBeenCalledTimes(3);
    },
  );
  it.each(["checked_in", "cancelled", "no_show"])(
    "no contacta al proveedor para una reserva %s",
    async (status) => {
      state.reservation.status = status;
      const sender = vi.fn();
      vi.stubGlobal("fetch", sender);
      expect(
        (
          await sendSurveyInvitationEmail(
            "reservation",
            "token",
            "survey@example.invalid",
            "key",
          )
        ).status,
      ).toBe("failed");
      expect(sender).not.toHaveBeenCalled();
    },
  );
  it("no envía con la opción posestadía apagada ni a un email que cambió", async () => {
    const sender = vi.fn();
    vi.stubGlobal("fetch", sender);
    state.cfg.checkoutEnabled = false;
    await sendSurveyInvitationEmail(
      "reservation",
      "token",
      "survey@example.invalid",
      "key",
    );
    state.cfg.checkoutEnabled = true;
    await sendSurveyInvitationEmail(
      "reservation",
      "token",
      "different@example.invalid",
      "key",
    );
    expect(sender).not.toHaveBeenCalled();
  });
});
