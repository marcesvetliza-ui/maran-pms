export type WebCheckinTerms = { version: number; text: string; savedAt: string; savedBy: string | null };

export type WebCheckinStaySnapshot = {
  guestDetails?: import("./webCheckinGuestDetails").WebCheckinGuestDetails;
  code: string;
  checkInDate: string;
  checkOutDate: string;
  roomType: string | null;
  roomNumber: string | null;
  companions: Array<{
    firstName: string;
    lastName: string;
    documentType: string | null;
    documentNumber: string | null;
    nationality: string | null;
  }>;
};

export type WebCheckinInboxItem = {
  guestDetails?: import("./webCheckinGuestDetails").WebCheckinGuestDetails | null;
  reservationId: string;
  formId: string | null;
  code: string;
  firstName: string;
  lastName: string;
  roomNumber: string | null;
  checkInDate: string;
  checkOutDate: string;
  status: "not_generated" | "pending" | "completed" | "expired";
  completedAt: string | null;
  canGenerate: boolean;
};

export const WEB_CHECKIN_TERMS_LIMIT = 20000;

export const INITIAL_WEB_CHECKIN_TERMS = `TÉRMINOS Y CONDICIONES — MARAN SUITES & TOWERS

1. HORARIOS
   • Check-in: desde las 15:00 hs.
   • Check-out: hasta las 11:00 hs.
   • Early check-in y late check-out sujetos a disponibilidad y pueden tener cargo adicional.

2. POLÍTICA DE CANCELACIÓN
   • Cancelaciones con más de 48 hs. de antelación: sin cargo.
   • Cancelaciones con menos de 48 hs.: se cobra la primera noche.
   • No show: se cobra el 100 % de la reserva.

3. REGLAMENTO INTERNO
   • No se permiten visitas externas en las habitaciones fuera del horario de recepción.
   • Está prohibido fumar en habitaciones y áreas comunes.
   • El hotel no se responsabiliza por objetos de valor no depositados en la caja fuerte.
   • El huésped es responsable por daños causados a las instalaciones.
   • Mascotas no admitidas (salvo política especial escrita).

4. DATOS PERSONALES
   Conforme a la Ley 25.326 de Protección de Datos Personales, los datos provistos son utilizados exclusivamente para:
   • Cumplimentar el registro exigido por autoridades de seguridad (Libro de Policía / RENAPER).
   • Gestión interna de la reserva y comunicaciones vinculadas al alojamiento.

5. REGISTRO POLICIAL
   El titular y todos los acompañantes mayores de 16 años quedan registrados en el Libro de Policía del establecimiento, conforme normativa vigente.

6. RESPONSABILIDAD
   El establecimiento no se hace responsable por pérdidas, robos u otros eventos ajenos a su control directo en áreas públicas.

Al confirmar este Pre-Ingreso, el titular declara haber leído y aceptado en su totalidad los presentes términos y condiciones, como así también el reglamento interno del hotel.`;
