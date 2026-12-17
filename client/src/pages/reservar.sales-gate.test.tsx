import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import ReservarPage from "./reservar";

let client: QueryClient;
const hotel = { name: "Hotel sintético", phone: "123456", email: "hotel@example.invalid" };
beforeEach(() => { client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } }); });
afterEach(() => { cleanup(); client.clear(); vi.unstubAllGlobals(); });
it("shows contact information and no sales form while public sales are disabled", async () => {
  const fetcher = vi.fn(async (_input: RequestInfo | URL) => Response.json({ ...hotel, bookingSalesEnabled: false }));
  vi.stubGlobal("fetch", fetcher);
  render(<QueryClientProvider client={client}><ReservarPage /></QueryClientProvider>);
  expect(await screen.findByText("Teléfono: 123456")).toBeInTheDocument();
  expect(screen.getByText("Reservas online no habilitadas")).toBeInTheDocument();
  expect(screen.queryByTestId("input-checkin")).not.toBeInTheDocument();
  expect(fetcher.mock.calls.every(([url]) => String(url).endsWith("/hotel-info"))).toBe(true);
});
it("queries the same adult/child composition sent at confirmation", async () => {
  const fetcher = vi.fn(async (input: RequestInfo | URL) => Response.json(String(input).includes("hotel-info")
    ? { ...hotel, bookingSalesEnabled: true } : { results: [] }));
  vi.stubGlobal("fetch", fetcher);
  render(<QueryClientProvider client={client}><ReservarPage /></QueryClientProvider>);
  await screen.findByTestId("input-checkin");
  const user = userEvent.setup();
  await user.click(screen.getByTestId("select-children"));
  await user.click(screen.getByRole("option", { name: "1 niño" }));
  await user.click(screen.getByTestId("btn-buscar-habitaciones"));
  expect(fetcher.mock.calls.some(([url]) => String(url).includes("adults=2&children=1"))).toBe(true);
});
it('sends the selected opaque variant offer back with confirmation',async()=>{
 const offer={roomTypeId:'synthetic',name:'Doble de prueba',maxOccupancy:2,availableRooms:1,ratePlanId:'own',offerId:'remote-variant:reference',totalPrice:200,pricePerNight:100,nights:2,currency:'ARS',discountPercent:0,amenities:[],photos:[],ratePlanName:'Plan propio'};
 const fetcher=vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>Response.json(String(input).includes('hotel-info')?{...hotel,bookingSalesEnabled:true}:init?.method==='POST'?{success:true,reservationCode:'SYN',totalAmount:200,checkIn:JSON.parse(String(init.body)).checkIn,checkOut:JSON.parse(String(init.body)).checkOut,nights:2,currency:'ARS',guestName:'Test Synthetic'}:{results:[offer],nights:2}));
 vi.stubGlobal('fetch',fetcher);render(<QueryClientProvider client={client}><ReservarPage/></QueryClientProvider>);
 const user=userEvent.setup();await screen.findByTestId('input-checkin');await user.click(screen.getByTestId('btn-buscar-habitaciones'));
 await user.click(await screen.findByTestId('card-room-type-synthetic'));await user.click(screen.getByTestId('btn-continuar-datos'));
 await user.type(screen.getByTestId('input-firstname'),'Test');await user.type(screen.getByTestId('input-lastname'),'Synthetic');await user.type(screen.getByTestId('input-email'),'test@example.invalid');
 await user.click(screen.getByTestId('btn-confirmar-reserva'));
 const request=fetcher.mock.calls.find(([,init])=>init?.method==='POST');expect(request).toBeDefined();expect(JSON.parse(String(request![1]?.body))).toMatchObject({offerId:offer.offerId,ratePlanId:'own',expectedTotalAmount:200});
 expect(screen.queryByText(offer.offerId)).not.toBeInTheDocument();
});

it.each([['only two layouts', ['Doble matrimonial', 'Camas separadas']], ['no preference selector', []]])('uses the selected category bed preferences: %s', async (_label, bedPreferences) => {
  const offer = { roomTypeId: 'executive', name: 'Ejecutiva', maxOccupancy: 2, bedPreferences, availableRooms: 1, ratePlanId: 'own', totalPrice: 200, pricePerNight: 100, nights: 2, currency: 'ARS', discountPercent: 0, amenities: [], photos: [] };
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => Response.json(String(input).includes('hotel-info') ? { ...hotel, bookingSalesEnabled: true, address: 'Alameda de la Federación 698', checkInTime: '15:00', checkOutTime: '10:00' } : { results: [offer], nights: 2 })));
  render(<QueryClientProvider client={client}><ReservarPage /></QueryClientProvider>);
  const user = userEvent.setup();
  await screen.findByTestId('input-checkin');
  expect(screen.getByText(/Check-out hasta las 10:00 hs/)).toBeInTheDocument();
  expect(screen.getByText('Alameda de la Federación 698')).toBeInTheDocument();
  await user.click(screen.getByTestId('btn-buscar-habitaciones'));
  await user.click(await screen.findByTestId('card-room-type-executive'));
  await user.click(screen.getByTestId('btn-continuar-datos'));
  expect(screen.queryByRole('button', { name: /Cama grande \+ camas chicas/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Tres camas separadas/ })).not.toBeInTheDocument();
  if (!bedPreferences.length) expect(screen.queryByText(/Preferencia de camaje/)).not.toBeInTheDocument();
  if (bedPreferences.length) {
    expect(screen.getByRole('button', { name: /Doble matrimonial/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Camas separadas/ })).toBeInTheDocument();
  }
});
