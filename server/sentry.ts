import * as Sentry from "@sentry/node";
import { redactGoogleReviewEvent, isGoogleReviewBreadcrumb } from "./reviews/googlePrivacy";
import { isBookingManagementLocation, isBookingManagementBreadcrumb } from '@shared/bookingManagementPrivacy';

export function initSentry() {
  const dsn = process.env.SENTRY_DSN;
  if (!dsn) {
    console.log("[sentry] SENTRY_DSN no configurado — monitoreo de errores deshabilitado");
    return;
  }

  Sentry.init({
    dsn,
    environment: process.env.NODE_ENV || "development",
    tracesSampleRate: 0.2,
    beforeSend(event) {
      if (process.env.NODE_ENV !== "production") return null;
      if (isBookingManagementLocation(event.request?.url)) return null;
      return redactGoogleReviewEvent(event);
    },
    beforeSendTransaction: event => isBookingManagementLocation(event.request?.url) ? null : redactGoogleReviewEvent(event),
    beforeBreadcrumb: breadcrumb => isGoogleReviewBreadcrumb(breadcrumb.data) || isBookingManagementBreadcrumb(breadcrumb.data) ? null : breadcrumb,
  });

  console.log("[sentry] Monitoreo de errores activo");
}

export function captureException(err: unknown, context?: Record<string, unknown>) {
  if (!process.env.SENTRY_DSN) return;
  Sentry.withScope((scope) => {
    if (context) scope.setExtras(context);
    Sentry.captureException(err);
  });
}

export function setSentryUser(user: { id: string; username: string; role: string } | null) {
  if (!process.env.SENTRY_DSN) return;
  if (user) {
    Sentry.setUser({ id: user.id, username: user.username, role: user.role } as any);
  } else {
    Sentry.setUser(null);
  }
}

export { Sentry };
