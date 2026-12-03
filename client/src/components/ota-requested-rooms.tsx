import type { OtaBookingRequest } from "@shared/otaBookingRequest";
import { displayOtaOccupancy } from "@shared/otaBookingRequest";
import { OtaRoomDetailsSummary } from "./ota-room-details";
export function OtaRequestedRooms({ request }: { request: OtaBookingRequest }) {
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
          </div>
        ))}
      </div>
    </section>
  );
}
