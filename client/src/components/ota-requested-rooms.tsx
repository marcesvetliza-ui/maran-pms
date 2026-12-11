import { OtaSourceRoomPrices } from "./ota-source-pricing";
import type { OtaSourcePricing } from "@shared/otaSourcePricing";
import type { OtaBookingRequest } from "@shared/otaBookingRequest";
import { displayOtaOccupancy } from "@shared/otaBookingRequest";
import { OtaRoomDetailsSummary } from "./ota-room-details";
export function OtaRequestedRooms({
  request,
  pricing,
}: {
  request: OtaBookingRequest;
  pricing?: OtaSourcePricing | null;
}) {
  if (!request.rooms.length) return null;
  return (
    <section
      aria-label="Habitaciones solicitadas en el canal"
      className="space-y-3"
    >
      <h3 className="font-semibold">Habitaciones solicitadas en el canal</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        {request.rooms.map((room, index) => (
          <div
            key={room.key}
            className="rounded-lg border p-3 space-y-2 min-w-0"
          >
            <p className="font-medium">
              Habitación {index + 1}
              {room.category ? ` · ${room.category}` : ""}
            </p>
            <p>{displayOtaOccupancy(room.occupancy)}</p>
            {room.channelCategory && room.channelCategory !== room.category && (
              <p className="text-sm">
                Tipo y categoría del canal: {room.channelCategory}
              </p>
            )}
            <p className="text-sm">
              Plan de comida:{" "}
              {room.mealPlan
                ? (
                    {
                      breakfast: "Desayuno",
                      room_only: "Sólo alojamiento",
                      half_board: "Media pensión",
                      full_board: "Pensión completa",
                      all_inclusive: "Todo incluido",
                    } as Record<string, string>
                  )[room.mealPlan] || room.mealPlan
                : "No informado"}
            </p>
            {room.ratePlan && (
              <p className="text-sm">Plan tarifario: {room.ratePlan}</p>
            )}
            {!!room.details?.guestNames.length && (
              <p className="text-muted-foreground">
                Huéspedes informados: {room.details.guestNames.join(", ")}
              </p>
            )}
            {room.details?.bedRequest ? (
              <OtaRoomDetailsSummary details={room.details} bedsOnly />
            ) : (
              <p className="text-muted-foreground">
                Sin pedido de camas disponible en los datos consultados.
              </p>
            )}
            {pricing &&
              pricing.rooms.filter((p) => p.key === room.key).length === 1 && (
                <OtaSourceRoomPrices
                  room={pricing.rooms.find((p) => p.key === room.key)!}
                  currency={pricing.currency}
                />
              )}
          </div>
        ))}
      </div>
    </section>
  );
}
