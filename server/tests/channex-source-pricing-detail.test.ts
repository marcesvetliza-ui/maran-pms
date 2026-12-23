import { it, expect } from "vitest";
import { channelSourcePricing } from "../channex/sourcePricing";
import { channelInfo } from "../channex/channelInfo";
const fixture = () => ({
  attributes: {
    currency: "USD",
    amount: "82.40",
    rooms: [
      {
        booking_room_id: "room-a",
        amount: "82.40",
        days: { "2026-12-15": "68.10" },
        taxes: [
          {
            name: "Impuesto informado",
            total_price: "14.30",
            is_inclusive: false,
          },
        ],
      },
    ],
  },
});
it("expone neto, impuestos y total exactos sin modificar el mensaje original", () => {
  const raw = fixture(),
    before = structuredClone(raw);
  expect(channelSourcePricing(raw)).toMatchObject({
    currency: "USD",
    netCents: 6810,
    taxCents: 1430,
    totalCents: 8240,
    status: "reported",
    rooms: [
      { key: "room-a", nights: [{ date: "2026-12-15", amountCents: 6810 }] },
    ],
  });
  expect(raw).toEqual(before);
});
it("no suma impuestos de nuevo cuando las tarifas diarias ya son finales", () => {
  const raw = fixture();
  raw.attributes.rooms[0].days["2026-12-15"] = "82.40";
  raw.attributes.rooms[0].taxes[0].is_inclusive = true;
  expect(channelSourcePricing(raw)).toMatchObject({
    netCents: 6810,
    taxCents: 1430,
    totalCents: 8240,
    status: "reported",
  });
});
it("también acepta netos diarios con impuesto marcado incluido en el total", () => {
  const raw = fixture();
  raw.attributes.rooms[0].taxes[0].is_inclusive = true;
  expect(channelSourcePricing(raw)?.netCents).toBe(6810);
});
it.each([
  "missing-taxes",
  "wrong-taxes",
  "wrong-booking-total",
  "wrong-tax-currency",
  "unknown-inclusion",
  "bad-days",
  "duplicate-key",
])("no inventa un neto o impuesto ante %s", (problem) => {
  const raw: any = fixture(),
    room = raw.attributes.rooms[0];
  if (problem === "missing-taxes") delete room.taxes;
  if (problem === "wrong-taxes") room.taxes[0].total_price = "10.00";
  if (problem === "wrong-booking-total") raw.attributes.amount = "99.00";
  if (problem === "wrong-tax-currency") room.taxes[0].currency = "ARS";
  if (problem === "unknown-inclusion") delete room.taxes[0].is_inclusive;
  if (problem === "bad-days") room.days = { "not-a-date": "68.10" };
  if (problem === "duplicate-key") {
    raw.attributes.rooms.push(structuredClone(room));
    raw.attributes.amount = "164.80";
  }
  expect(channelSourcePricing(raw)).toMatchObject({
    netCents: null,
    taxCents: null,
  });
  expect(channelSourcePricing(raw)?.status).not.toBe("reported");
});
it("distingue cero informado de ausencia y conserva moneda y suma por habitación", () => {
  const raw = fixture();
  raw.attributes.rooms[0].taxes = [{ name: 'IVA', total_price: '0.00', is_inclusive: true }];
  raw.attributes.rooms[0].amount = "68.10";
  raw.attributes.amount = "136.20";
  raw.attributes.rooms.push({
    ...structuredClone(raw.attributes.rooms[0]),
    booking_room_id: "room-b",
  });
  expect(channelSourcePricing(raw)).toMatchObject({
    netCents: 13620,
    taxCents: 0,
    totalCents: 13620,
  });
  expect(
    channelSourcePricing({ attributes: { currency: "USD", amount: "82.40" } }),
  ).toMatchObject({ netCents: null, taxCents: null, status: "incomplete" });
});
it('no interpreta una lista vacía de impuestos como IVA cero ni como una exención', () => {
  const raw = fixture();
  raw.attributes.rooms[0].taxes = [];
  raw.attributes.rooms[0].amount = '68.10';
  raw.attributes.amount = '68.10';
  expect(channelSourcePricing(raw)).toMatchObject({ totalCents: 6810, netCents: null, taxCents: null, status: 'incomplete' });
});
it("separa modalidad, instrumento, cobrador y pago al hotel sin inferir Prepago de quién cobra", () => {
  const information = channelInfo({
    attributes: {
      ...fixture().attributes,
      payment_collect: "ota",
      payment_type: "credit_card",
      meta: {
        payment_type: "Prepago",
        payment_to_hotel: "Cuenta corriente",
        pnr: "PNR-SYNTHETIC",
      },
    },
  });
  expect(information).toMatchObject({
    pnr: "PNR-SYNTHETIC",
    paymentCollect: "ota",
    paymentType: "credit_card",
    bookingPayment: "prepaid",
    hotelPayment: "current_account",
  });
  expect(
    channelInfo({ attributes: { payment_collect: "ota" } }).bookingPayment,
  ).toBeUndefined();
  expect(
    channelInfo({
      attributes: {
        meta: { payment_to_hotel: "card 4111111111111111" },
        guarantee: { number: "4111111111111111" },
      },
    }).hotelPayment,
  ).toBeUndefined();
});
