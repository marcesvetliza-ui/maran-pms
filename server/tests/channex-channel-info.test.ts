import { expect, it } from "vitest";
import { channelInfo } from "../channex/channelInfo";
import { redactBooking } from "../channex/bookingRevision";
it("reads Despegar's source confirmation ID as the PNR, separately from its booking ID", () => {
  for (const confirmation of ["123456789", 123456789]) {
    const raw = { attributes: { ota_name: "Despegar", ota_reservation_code: "DESPEGAR-SYNTHETIC-123", meta: { confirmation_id: confirmation } } };
    const before = structuredClone(raw);
    expect(channelInfo(redactBooking(raw))).toMatchObject({ reference: "DESPEGAR-SYNTHETIC-123", pnr: "123456789" });
    expect(raw).toEqual(before);
  }
});
it("keeps explicit PNR precedence and does not relabel other channels' confirmation IDs", () => {
  const meta = { confirmation_id: "123456789", pnr: "EXPLICIT-PNR" };
  expect(channelInfo({ attributes: { ota_name: "Decolar.com", meta } }).pnr).toBe("EXPLICIT-PNR");
  expect(channelInfo({ attributes: { ota_name: "Decolar.com", meta: { confirmation_id: "123456789" } } }).pnr).toBe("123456789");
  expect(channelInfo({ attributes: { ota_name: "Booking.com", meta: { confirmation_id: "ANOTHER-CONFIRMATION" } } }).pnr).toBeNull();
  expect(channelInfo({ attributes: { meta: { confirmation_id: "UNKNOWN-CHANNEL" } } }).pnr).toBeNull();
  for (const confirmation of [-1, 1.5, {}, "[redacted]", "bad\nvalue"]) {
    expect(channelInfo({ attributes: { ota_name: "Despegar", meta: { confirmation_id: confirmation } } }).pnr).toBeNull();
  }
});
it("keeps an explicit PNR distinct from OTA and Channex references, without payment instruments", () => {
  const raw = {
    id: "private-revision",
    attributes: {
      booking_id: "private-channex-id",
      ota_reservation_code: "OTA-EXAMPLE-123",
      meta: { pnr: "AB12CD", secret: "private-meta" },
      payment_collect: "ota",
      payment_type: "credit_card",
      guarantee: { number: "4111111111111111", cvv: "123" },
      notes: "Private remark",
    },
  };
  const before = structuredClone(raw);
  expect(channelInfo(redactBooking(raw))).toEqual({
    reference: "OTA-EXAMPLE-123",
    pnr: "AB12CD",
    paymentCollect: "ota",
    paymentType: "credit_card",
  });
  expect(raw).toEqual(before);
  expect(JSON.stringify(channelInfo(raw))).not.toMatch(
    /private|411111|guarantee|cvv/,
  );
});
it("does not invent a PNR from other references or a payment method from guarantee data", () => {
  expect(
    channelInfo({
      attributes: {
        ota_reservation_code: "REF-123",
        booking_id: "channex",
        unique_id: "unique",
        guarantee: { card_type: "visa" },
      },
    }),
  ).toEqual({
    reference: "REF-123",
    pnr: null,
    paymentCollect: null,
    paymentType: null,
  });
  expect(
    channelInfo({
      attributes: {
        pnr: "PNR-2",
        payment_collect: "property",
        payment_type: "bank_transfer",
      },
    }),
  ).toEqual({
    reference: null,
    pnr: "PNR-2",
    paymentCollect: "property",
    paymentType: "bank_transfer",
  });
});
it("tolerates missing, malformed and unsupported optional information without returning arbitrary payment values", () => {
  for (const a of [
    null,
    {},
    [],
    {
      pnr: "[redacted]",
      payment_collect: "private-payee",
      payment_type: "card 4111111111111111",
    },
    { meta: { pnr: "AB\nprivate" } },
  ])
    expect(channelInfo({ attributes: a })).toEqual({
      reference: null,
      pnr: null,
      paymentCollect: null,
      paymentType: null,
    });
});
