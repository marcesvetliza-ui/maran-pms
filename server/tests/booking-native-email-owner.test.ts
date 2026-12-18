import { beforeEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ select: vi.fn(), execute: vi.fn(), pdf: vi.fn(), transport: vi.fn() }));
vi.mock('../db', () => ({ db: { select: state.select, execute: state.execute }, withDatabaseTransaction: vi.fn() }));
vi.mock('../reservationConfirmationPdf', () => ({ generateReservationConfirmationPdf: state.pdf }));
vi.mock('../lib/smtpTransport', () => ({ createIpv4SmtpTransport: state.transport }));
import { sendConfirmationEmail } from '../email-service';
beforeEach(() => {
  vi.clearAllMocks();
  const rows = [[{ globalEnabled: true, confirmationEnabled: true }], [{ id: 'web', status: 'confirmed', guestId: 'guest', roomId: 'room' }],
    [{ email: 'guest@synthetic.invalid' }], [{ roomNumber: '501' }]];
  state.select.mockImplementation(() => ({ from: () => ({ where: async () => rows.shift() }) }));
  state.execute.mockResolvedValue({ rows: [{ '?column?': 1 }] });
});
it('leaves native booking confirmations to the transactional outbox without sending a duplicate legacy message', async () => {
  await sendConfirmationEmail('web');
  expect(state.execute).toHaveBeenCalledTimes(1);
  expect(state.pdf).not.toHaveBeenCalled(); expect(state.transport).not.toHaveBeenCalled();
});
