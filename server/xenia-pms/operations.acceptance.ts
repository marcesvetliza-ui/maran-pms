import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import pg from "pg";
import { expect, type Page } from "@playwright/test";

/** Invoked only by the disposable-cluster, compiled-PMS acceptance test. */
export async function exerciseQaOperations(page: Page, installation: {
  origin: string; databaseUrl: string; template: string;
  fixtureIds?: { guestId: string; roomId: string; roomTypeId: string; ratePlanId: string };
  validation?: {conceptName:string;conceptAmount:number;openingFund:number};
}, screenshotDir?: string) {
  const url = new URL(installation.databaseUrl);
  assert.equal(url.hostname, "localhost");
  assert.match(url.searchParams.get("host") || "", /^\/tmp\/xenia-multihotel-[^/]+\/socket$/);
  const pool = new pg.Pool({ connectionString: installation.databaseUrl });
  const origin = installation.origin, request = page.context().request, headers = { Origin: origin };
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date());
  const tomorrow = new Date(new Date(today + "T12:00:00Z").getTime() + 86400000).toISOString().slice(0, 10);
  const checks: string[] = [];
  const ids = installation.fixtureIds ?? { guestId: "xenia-qa-guest-1", roomId: "xenia-qa-room-102", roomTypeId: "xenia-qa-type", ratePlanId: "xenia-qa-rate" };
  const validation=installation.validation;
  const cashPayment = !!validation || installation.template === "aurora";
  const openingFund=validation?.openingFund??0,presetAmount=validation?.conceptAmount??1000;
  const mark = (message: string) => { checks.push(message); console.info(validation?'[Commercial validation]':'[QA operations]', installation.template, message); };
  let raceBlocker:pg.PoolClient|undefined,paymentRace:ReturnType<typeof request.post>|undefined,racePaymentId:string|undefined;
  const boundedJson = async (response: { json: () => Promise<any> }) => {
    let timer: ReturnType<typeof setTimeout>;
    try { return await Promise.race([response.json(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Error("Response body did not complete within 12 seconds")), 12000);
    })]); } finally { clearTimeout(timer!); }
  };
  page.setDefaultTimeout(12000);
  page.setDefaultNavigationTimeout(12000);
  try {
    assert.equal((await (await request.get(origin + "/api/xenia/installation")).json()).operationsEnabled, true);
    const health = await (await request.get(origin + "/healthz")).json();
    const revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    assert.equal(health.revision, revision);
    assert.equal(health.mode, validation?'commercial_validation':'qa');
    const actor = await (await request.get(origin + "/api/auth/me")).json();
    const actorName = actor.fullName || actor.username;
    // Open the real reception shift through the normal Caja UI.
    await page.goto(origin + "/cash-register");
    await page.getByTestId("btn-open-shift-reception").click();
    await page.getByTestId("btn-turno-tipo-mañana-reception").click();
    await page.getByTestId("select-opened-by-reception").click();
    await page.getByRole("option", { name: actorName, exact: true }).click();
    if(validation)await page.getByTestId('input-opening-fund-reception').fill(String(openingFund));
    const opened = page.waitForResponse(r => new URL(r.url()).pathname === "/api/cash/shifts/open");
    await page.getByTestId("btn-confirm-open-shift-reception").click();
    const openResponse = await opened;
    assert.equal(openResponse.status(), 201);
    const shift = await boundedJson(openResponse);
    if(validation) {
      const body=openResponse.request().postDataJSON();
      const replays=await Promise.all([request.post(origin+'/api/cash/shifts/open',{headers,data:body}),request.post(origin+'/api/cash/shifts/open',{headers,data:body})]);
      for(const response of replays)assert.equal(response.status(),200);
      assert.equal((await pool.query("SELECT count(*) FROM cash_movements WHERE shift_id=$1 AND source_type='opening_balance'",[shift.id])).rows[0].count,'1');
      assert.equal(shift.openedBy,actor.username);
      mark('initial cash fund and concurrent retries create one opening movement');
    }
    mark("native reception shift opening with the verified Xenia identity");

    const created = await request.post(origin + "/api/reservations", { timeout: 12000, headers, data: {
      ...ids,
      checkInDate: today, checkOutDate: tomorrow, nights: 1, numberOfGuests: 1,
      baseRatePerNight: "50000", finalRatePerNight: "50000", totalRoomAmount: "50000", status: "confirmed",
      notes: "Circuito individual de prueba, datos ficticios",
    } });
    assert.equal(created.status(), 201, await created.text());
    const reservation = await created.json();
    await page.goto(origin + "/check-in");
    await page.getByTestId("button-checkin-" + reservation.id).click();
    const checkedIn = page.waitForResponse(r => new URL(r.url()).pathname === `/api/reservations/${reservation.id}/check-in`);
    await page.getByTestId("button-confirm-checkin").click();
    const checkInResponse = await checkedIn;
    assert.equal(checkInResponse.status(), 200);
    assert.equal((await (await request.get(origin + "/api/reservations/" + reservation.id)).json()).status, "checked_in");
    mark("native check-in and durable room/stay state");

    const openFolio = async () => {
      await page.goto(origin + "/reservations");
      await page.getByTestId("button-filter-all").click();
      await page.getByTestId("reservation-row-" + reservation.id).click();
      await page.getByRole("tab", { name: "Folio", exact: true }).click();
    };
    await openFolio();
    await page.getByTestId("button-add-charge").click();
    await page.getByTestId("select-charge-preset").click();
    await page.getByRole("option", { name: validation?.conceptName??"Agua de prueba", exact: true }).click();
    const charged = page.waitForResponse(r => new URL(r.url()).pathname === "/api/charges" && r.request().method() === "POST");
    await page.getByTestId("button-confirm-charge").click();
    const chargeResponse = await charged;
    assert.equal(chargeResponse.status(), 201);
    const charge = await boundedJson(chargeResponse), chargeBody = chargeResponse.request().postDataJSON();
    assert.equal((await request.post(origin + "/api/charges", { timeout: 12000, headers, data: chargeBody })).status(), 200);
    assert.equal((await request.post(origin + "/api/charges", { timeout: 12000, headers, data: { ...chargeBody, amount: "2000" } })).status(), 409);
    assert.equal((await pool.query("SELECT count(*) FROM charges WHERE id=$1", [charge.id])).rows[0].count, "1");
    assert.equal((await pool.query("SELECT count(*) FROM folio_movements WHERE source_type='charge' AND source_id=$1", [charge.id])).rows[0].count, "1");
    mark("native consumption, identical replay and conflicting replay without duplicate ledger entries");

    // Inject a local-only ledger failure: the charge and audit must roll back too.
    const failureBody = { ...chargeBody, operationId: randomUUID(), description: "Fallo controlado de ledger", amount: "250" };
    await pool.query(`CREATE FUNCTION xenia_pms.fail_test_charge() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.description='Fallo controlado de ledger' THEN RAISE EXCEPTION 'synthetic ledger failure'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER xenia_test_charge_failure BEFORE INSERT ON folio_movements FOR EACH ROW EXECUTE FUNCTION xenia_pms.fail_test_charge();`);
    assert.equal((await request.post(origin + "/api/charges", { timeout: 12000, headers, data: failureBody })).status(), 500);
    assert.equal((await pool.query("SELECT count(*) FROM charges WHERE id=$1", ["xenia-qa-charge:" + failureBody.operationId])).rows[0].count, "0");
    await pool.query("DROP TRIGGER xenia_test_charge_failure ON folio_movements; DROP FUNCTION xenia_pms.fail_test_charge()");
    assert.equal((await request.post(origin + "/api/charges", { timeout: 12000, headers, data: failureBody })).status(), 201);
    mark("transaction rollback after a synthetic ledger failure and safe retry");

    assert.equal((await request.post(origin + `/api/reservations/${reservation.id}/check-out`, { timeout: 12000, headers, data: { requireSettled: true } })).status(), 409);
    assert.equal((await request.post(origin + `/api/reservations/${reservation.id}/check-out`, { timeout: 12000, headers, data: { forceCheckout: true } })).status(), 400);
    assert.equal((await request.patch(origin + `/api/reservations/${reservation.id}`, { timeout: 12000, headers, data: { status: "checked_out" } })).status(), 403);
    assert.equal((await (await request.get(origin + "/api/reservations/" + reservation.id)).json()).status, "checked_in");
    mark("pending balance blocks checkout and direct status/forced-departure bypasses");

    await openFolio();
    const folio = await (await request.get(origin + `/api/reservations/${reservation.id}/folio`)).json();
    const expected = Number(folio.balance);
    assert.equal(expected, 50000+presetAmount+250);
    let paymentBody: any, droppedStatus: number | undefined;
    await page.route(origin + "/api/payments", async route => {
      if (route.request().method() !== "POST" || paymentBody) return route.continue();
      paymentBody = route.request().postDataJSON();
      const response = await route.fetch();
      droppedStatus = response.status();
      await route.abort("failed");
    });
    await page.getByTestId("button-add-payment").click();
    await page.getByTestId("input-payment-amount-0").fill(expected.toFixed(2));
    if (!cashPayment) {
      await page.getByTestId("select-payment-method-0").click();
      await page.getByRole("option", { name: "Transferencia", exact: true }).click();
    }
    await page.getByTestId("button-confirm-payment").click();
    await expect(page.getByText("Error al registrar pago", { exact: true })).toBeVisible();
    assert.equal(droppedStatus, 201);
    // Reload the real UI and retry exactly the uncertain operation.
    await page.reload();
    await page.unroute(origin + "/api/payments");
    await openFolio();
    await page.getByTestId("button-add-payment").click();
    await page.getByTestId("input-payment-amount-0").fill(expected.toFixed(2));
    if (!cashPayment) {
      await page.getByTestId("select-payment-method-0").click();
      await page.getByRole("option", { name: "Transferencia", exact: true }).click();
    }
    const recovered = page.waitForResponse(r => new URL(r.url()).pathname === "/api/payments" && r.request().method() === "POST");
    await page.getByTestId("button-confirm-payment").click();
    const recovery = await recovered;
    assert.equal(recovery.status(), 200);
    assert.equal(recovery.request().postDataJSON().paymentRequestId, paymentBody.paymentRequestId);
    const payment = await boundedJson(recovery);
    assert.equal((await request.post(origin + "/api/payments", { timeout: 12000, headers, data: { ...paymentBody, amount: "1" } })).status(), 409);
    assert.equal((await pool.query("SELECT count(*) FROM payments WHERE reservation_id=$1", [reservation.id])).rows[0].count, "1");
    assert.equal((await pool.query("SELECT count(*) FROM cash_movements WHERE payment_id=$1", [payment.id])).rows[0].count, "1");
    mark("lost payment response, reload and native retry preserve the operation identity and a single payment/Caja entry");
    if (screenshotDir) {
      mkdirSync(screenshotDir, { recursive: true });
      await page.screenshot({ path: `${screenshotDir}/${installation.template}-folio-pagado.png` });
    }

    // The published acceptance uncovered an unconditional optional restaurant
    // schema join here. Exercise the actual read endpoint before closing Caja.
    const visibleMovements=await request.get(origin+'/api/cash/movements?shiftId='+shift.id);
    assert.equal(visibleMovements.status(),200);
    const ownedMovements=await visibleMovements.json();assert.ok(ownedMovements.some((row:any)=>row.paymentId===payment.id));
    mark('actual Caja movement endpoint reads hotel payments without an optional event schema');

    // Tomorrow's scheduled departure is intentionally absent from today's
    // departure list. Exercise the PMS's early-departure action in its folio.
    await page.getByTestId("button-early-checkout").click();
    const departed = page.waitForResponse(r => new URL(r.url()).pathname === `/api/reservations/${reservation.id}/check-out` && r.request().method() === "POST");
    await page.getByTestId("button-confirm-xenia-qa-checkout").click();
    const departure = await departed;
    assert.equal(departure.status(), 200);
    assert.equal((await (await request.get(origin + "/api/reservations/" + reservation.id)).json()).status, "checked_out");
    assert.equal(Number((await (await request.get(origin + `/api/reservations/${reservation.id}/folio`)).json()).balance), 0);
    assert.equal((await pool.query("SELECT count(*) FROM sales_invoices")).rows[0].count, "0");
    mark("native checkout at zero balance without issuing fiscal documents");

    if(validation) {
      const available=(await (await request.get(origin+'/api/rooms')).json()).find((room:any)=>room.id!==ids.roomId&&room.isActive!==false&&room.status==='available');
      assert.ok(available);
      const createdRace=await request.post(origin+'/api/reservations',{headers,data:{...ids,roomId:available.id,
        checkInDate:today,checkOutDate:tomorrow,nights:1,numberOfGuests:1,baseRatePerNight:'50000',finalRatePerNight:'50000',totalRoomAmount:'50000',status:'confirmed'}});
      assert.equal(createdRace.status(),201);const raceReservation=await createdRace.json();
      raceBlocker=await pool.connect();await raceBlocker.query('BEGIN');
      await raceBlocker.query('SELECT id FROM reservations WHERE id=$1 FOR UPDATE',[raceReservation.id]);
      const pid=(await raceBlocker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      racePaymentId=randomUUID();
      paymentRace=request.post(origin+'/api/payments',{headers,timeout:30000,data:{paymentRequestId:racePaymentId,reservationId:raceReservation.id,amount:'1',method:'efectivo',date:today,billingTarget:'guest'}});
      await expect.poll(async()=>Number((await pool.query(`SELECT count(*) FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1=ANY(pg_blocking_pids(pid))`,[pid])).rows[0].count),{timeout:5000}).toBeGreaterThan(0);
    }

    await page.goto(origin + "/cash-register");
    await page.getByTestId("btn-close-shift-header-reception").click();
    if (cashPayment) {
      await page.getByText("Billetes $1.000", { exact: true }).locator("..").locator("input").fill(String(Math.floor((expected+openingFund)/1000)));
      await page.getByText("Monedas ($)", { exact: true }).locator("..").locator("input").fill(((expected+openingFund)%1000).toFixed(2));
    }
    await page.getByTestId("select-closed-by-reception").click();
    await page.getByRole("option", { name: actorName, exact: true }).click();
    const closed = page.waitForResponse(r => new URL(r.url()).pathname === `/api/cash/shifts/${shift.id}/close`);
    await page.getByTestId("btn-confirm-close-shift-reception").click();
    const closeResponse = await closed;
    assert.equal(closeResponse.status(), 200);
    const closing = await boundedJson(closeResponse);
    assert.equal(Number(closing.summary.totalCash), cashPayment ? expected+openingFund : 0);
    assert.equal(Number(closing.summary.totalTransfer), cashPayment ? 0 : expected);
    assert.equal(Number(closing.summary.totalGeneral), expected+openingFund);
    assert.equal(Number(closeResponse.request().postDataJSON().efectivoContado) - Number(closing.summary.totalCash), 0);
    assert.equal(closing.shift.closedBy, actor.username);
    assert.equal((await pool.query("SELECT count(*) FROM cash_closing_summaries WHERE shift_id=$1", [shift.id])).rows[0].count, "1");
    mark("native cash count and shift closing reconcile exactly with the durable payment");
    const printed=page.waitForEvent('popup');printed.catch(()=>{});
    await page.getByTestId('btn-print-closing-reception').click();
    const closingPrint=await printed;await closingPrint.waitForLoadState('domcontentloaded');
    await expect(closingPrint.locator('body')).toContainText(health.propertyName);
    assert.doesNotMatch(await closingPrint.locator('body').innerText(),/Maran Suites/);
    await closingPrint.close();mark('native closing print uses the property identity in header and footer');
    if(validation) {
      await expect(page.getByTestId('validation-cash-reconciliation')).toContainText('Efectivo esperado');
      await expect(page.getByTestId('validation-cash-reconciliation')).toContainText('61.350,25');
      await expect(page.getByRole('dialog',{name:'Resumen de Cierre'})).toContainText('FONDOS Y COBROS NETOS');
    }
    if(screenshotDir)await page.screenshot({path:`${screenshotDir}/${installation.template}-cierre-caja.png`});
    if(validation) {
      await raceBlocker!.query('COMMIT');raceBlocker!.release();raceBlocker=undefined;
      assert.equal((await paymentRace!).status(),409);
      assert.equal((await pool.query('SELECT count(*) FROM payments WHERE payment_request_id=$1',[racePaymentId])).rows[0].count,'0');
      mark('a payment waiting during closure is rejected atomically instead of moving into the unassigned next shift');
      assert.equal((await request.post(origin+'/api/payments',{headers,data:paymentBody})).status(),200);
      const body=closeResponse.request().postDataJSON();
      assert.equal((await request.post(origin+`/api/cash/shifts/${shift.id}/close`,{headers,data:body})).status(),200);
      const reconciliation=await request.get(origin+`/api/xenia/validation/cash-reconciliations/${shift.id}`);
      assert.equal(reconciliation.status(),200);assert.equal((await reconciliation.json()).difference,'0.00');
      assert.equal(Number((await pool.query('SELECT sum(amount) AS amount FROM cash_movements WHERE shift_id=$1',[closing.turnoNuevo.id])).rows[0].amount),expected+openingFund);
      const invalid=await request.post(origin+'/api/payments',{headers,data:{...paymentBody,paymentRequestId:randomUUID(),method:'mercadopago'}});
      assert.equal(invalid.status(),400);
      await page.reload();
      await page.getByTestId('btn-tomar-turno-reception').click();
      await page.getByTestId('select-tomar-turno-operador-reception').click();
      await page.getByRole('option',{name:actorName,exact:true}).click();
      const taking=page.waitForResponse(r=>r.url().endsWith(`/api/cash/shifts/${closing.turnoNuevo.id}/tomar`));
      await page.getByTestId('btn-confirm-tomar-turno-reception').click();assert.equal((await taking).status(),200);
      const taken=await (await request.get(origin+'/api/cash/shifts/current?area=reception')).json();
      assert.equal(taken.openedBy,actor.username);assert.equal(taken.turnoTipo,'tarde');
      const shortage=await request.post(origin+`/api/cash/shifts/${taken.id}/close`,{headers,data:{operationId:randomUUID(),efectivoContado:expected+openingFund-1000}});
      assert.equal(shortage.status(),200);const next=await shortage.json();
      assert.equal(Number(next.reconciliation.difference),-1000);
      assert.equal(Number(next.reconciliation.expectedCash),expected+openingFund);
      assert.equal(Number(next.reconciliation.countedCash),expected+openingFund-1000);
      mark('verified operator takes the handover; expected, counted, shortage and carried cash stay distinct');
    }
    await page.goto(origin+'/cash-register');await page.getByTestId('tab-historial').click();
    const historyResponse=await request.get(origin+'/api/cash/summary');assert.equal(historyResponse.status(),200);
    await page.getByTestId('btn-view-detail-'+closing.summary.id).click();
    const historyPrint=page.waitForEvent('popup');historyPrint.catch(()=>{});
    await page.getByTestId('btn-print-detail-'+shift.id).click();const printedHistory=await historyPrint;
    await printedHistory.waitForLoadState('domcontentloaded');await expect(printedHistory.locator('body')).toContainText(health.propertyName);
    assert.doesNotMatch(await printedHistory.locator('body').innerText(),/Maran Suites/);await printedHistory.close();
    mark('native historical closing print retains the property identity and its saved totals');

    for (const path of ["/api/billing/emit", "/api/billing/invoices", "/api/channex/ari/sync", "/api/cash/init-shifts",
      "/api/cash/movements", "/api/admin/init-cash-configs", "/api/system-users"])
      assert.equal((await request.post(origin + path, { timeout: 12000, headers, data: {} })).status(), 403, path);
    assert.equal((await request.post(origin + "/api/payments", { timeout: 12000, headers, data: { ...paymentBody,
      paymentRequestId: randomUUID(), invoiceData: { id: 1 } } })).status(), 400);
    mark("fiscal, integration, manual-Caja and administration writers remain blocked");
    if (screenshotDir) writeFileSync(`${screenshotDir}/${installation.template}-operaciones.json`, JSON.stringify({
      status: "passed", environment: "owned synthetic PostgreSQL; compiled PMS over local HTTPS; native Chromium UI",
      template: installation.template, mode:validation?'commercial_validation':'qa', revision, checks, roomTotal: 50000, consumptions: presetAmount+250, paid: expected,openingFund,
      paymentMethod: cashPayment ? "cash" : "transfer", countedCash: cashPayment ? expected+openingFund : 0,
      finalBalance: 0, cashDifference: 0, paymentCount: 1, fiscalDocuments: 0,
      actualHotelOperations: 0, providerCalls: 0, at: new Date().toISOString(),
    }, null, 2));
  } finally {
    if(raceBlocker){await raceBlocker.query('ROLLBACK');raceBlocker.release();}
    if(paymentRace)await Promise.allSettled([paymentRace]);
    await pool.end();
  }
}
