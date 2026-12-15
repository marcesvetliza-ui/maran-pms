import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { OtaSourcePriceSummary, OtaSourceRoomPrices } from './ota-source-pricing';
afterEach(cleanup);
it('shows source nights unchanged and the original total with a separate rounding cent, without inventing net or VAT', () => {
  render(<OtaSourceRoomPrices currency="USD" room={{ key:'room',totalCents:16297,netCents:null,taxCents:null,status:'incomplete',roundingCents:1,
    nights:[{date:'2026-12-26',amountCents:8148},{date:'2026-12-27',amountCents:8148}],taxes:[] }} />);
  expect(screen.getAllByText('USD 81,48')).toHaveLength(2);
  expect(screen.getByText('USD 162,97')).toBeInTheDocument();
  expect(screen.getAllByText('No informado')).toHaveLength(2);
  expect(screen.getByText(/Ajuste por redondeo de tarifas: USD 0,01/)).toBeInTheDocument();
  expect(screen.queryByText('USD 81,49')).not.toBeInTheDocument();
});
it.each(['summary','room'])('shows the declared Booking net, VAT, total and downward cent in the %s', kind => {
  const room={key:'room',totalCents:8975,netCents:7418,taxCents:1558,status:'reported' as const,roundingCents:-1,nights:[],taxes:[]};
  render(kind === 'summary' ? <OtaSourcePriceSummary currency="USD" amounts={room}/> : <OtaSourceRoomPrices currency="USD" room={room}/>);
  for(const text of ['USD 74,18','USD 15,58','USD 89,75']) expect(screen.getByText(text)).toBeInTheDocument();
  expect(screen.getAllByText(/Ajuste por redondeo de tarifas: USD -0,01/)).toHaveLength(1);
  expect(screen.queryByText(/requiere revisión/)).not.toBeInTheDocument();
});
