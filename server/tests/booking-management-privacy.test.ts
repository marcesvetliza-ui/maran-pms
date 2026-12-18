import { expect, it } from 'vitest';
import { isBookingManagementLocation, isBookingManagementBreadcrumb } from '@shared/bookingManagementPrivacy';
it('excludes bearer management links and navigation breadcrumbs from telemetry', () => {
  expect(isBookingManagementLocation('https://hotel.invalid/api/public/booking/manage/secret/cancel')).toBe(true);
  expect(isBookingManagementLocation('/reservar/gestionar/secret')).toBe(true);
  expect(isBookingManagementBreadcrumb({ from: '/reservar/gestionar/secret', to: '/reservar' })).toBe(true);
  expect(isBookingManagementLocation('/api/public/booking/availability')).toBe(false);
  expect(isBookingManagementBreadcrumb({ url: '/api/rooms' })).toBe(false);
});
