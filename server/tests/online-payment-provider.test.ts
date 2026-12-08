import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decryptPaymentSecret, encryptPaymentSecret, MercadoPagoTestClient, paymentCents, verifiedCheckoutUrl, verifyPaymentSignature } from "../onlinePayments/provider";
afterEach(()=>vi.unstubAllEnvs());
describe("Mercado Pago test boundary",()=>{
 it("authenticates signatures and rejects tampering, duplicated query/header values and replayed timestamps",()=>{
  const secret="synthetic-signing-secret",ts="1796673600",now=Number(ts)*1000,id="123456",request="request-123";
  const hash=createHmac("sha256",secret).update(`id:${id};request-id:${request};ts:${ts};`).digest("hex");
  const signature=`ts=${ts},v1=${hash}`;
  expect(verifyPaymentSignature(signature,request,id,secret,now)).toBe(true);
  expect(verifyPaymentSignature(signature,request,"123457",secret,now)).toBe(false);
  expect(verifyPaymentSignature(signature,request,[id,id],secret,now)).toBe(false);
  expect(verifyPaymentSignature(signature+",ts="+ts,request,id,secret,now)).toBe(false);
  expect(verifyPaymentSignature(signature,request,id,secret,now+301000)).toBe(false);
  expect(verifyPaymentSignature(undefined,request,id,secret,now)).toBe(false);
 });
 it("binds encrypted credentials to their configuration and purpose",()=>{
  vi.stubEnv("ONLINE_PAYMENTS_ENCRYPTION_KEY","synthetic-".repeat(8));
  const value=encryptPaymentSecret("TEST-secret-never-returned","one:token");
  expect(value).not.toContain("TEST-secret");expect(decryptPaymentSecret(value,"one:token")).toBe("TEST-secret-never-returned");
  expect(()=>decryptPaymentSecret(value,"two:token")).toThrow();expect(()=>decryptPaymentSecret(value,"one:signature")).toThrow();
 });
 it.each(["0","-1","1.001","1e5","Infinity","100000000.00"])("rejects an invalid money amount %s",value=>expect(paymentCents(value)).toBeNull());
 it("preserves centavos and does not accept arbitrary API destinations or retry uncertain writes",async()=>{
  expect(paymentCents("1234.56")).toBe(123456);
  const transport=vi.fn().mockRejectedValue(new Error("lost response"));
  const client=new MercadoPagoTestClient("TEST-synthetic",transport);
  await expect(client.call("/checkout/preferences","POST",{},"same-id")).rejects.toThrow("No se confirmó");
  expect(transport).toHaveBeenCalledTimes(1);expect(transport.mock.calls[0][0]).toBe("https://api.mercadopago.com/checkout/preferences");
  expect(transport.mock.calls[0][1]).toMatchObject({redirect:"error",headers:expect.objectContaining({"X-Idempotency-Key":"same-id"})});
  await expect(client.call("https://evil.invalid")).rejects.toThrow();expect(transport).toHaveBeenCalledTimes(1);
 });
 it("rejects live seller credentials and accepts explicitly identified test sellers",async()=>{
  const transport=vi.fn().mockImplementation(async()=>Response.json({id:123,site_id:"MLA",tags:[]}));
  await expect(new MercadoPagoTestClient("APP_USR-live",transport).testAccount()).rejects.toThrow("prueba");
  await expect(new MercadoPagoTestClient("TEST-static",transport).testAccount()).rejects.toThrow("Checkout Pro");
  transport.mockImplementation(async()=>Response.json({id:123,site_id:"MLA",tags:["test_user"]}));
  await expect(new MercadoPagoTestClient("TEST-static",transport).testAccount()).rejects.toThrow("Checkout Pro");
  await expect(new MercadoPagoTestClient("APP_USR-test-seller",transport).testAccount()).resolves.toBe("123");
 });
 it("uses only the exact init_point identity and strips unrelated query parameters",()=>{
  expect(verifiedCheckoutUrl("https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=123-pref&other=value","123-pref"))
   .toBe("https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=123-pref");
 });
 it.each([
  "https://sandbox.mercadopago.com.ar/checkout/v1/redirect?pref_id=123-pref",
  "https://www.mercadopago.com.ar.evil.invalid/checkout/v1/redirect?pref_id=123-pref",
  "https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=other",
  "https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=123-pref&pref_id=other",
  "http://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=123-pref",
  "https://user@www.mercadopago.com.ar/checkout/v1/redirect?pref_id=123-pref",
  "https://www.mercadopago.com.ar/other?pref_id=123-pref",
 ])("rejects an unverified checkout destination %s",url=>expect(()=>verifiedCheckoutUrl(url,"123-pref")).toThrow());
 it.each([
  ["TEST-synthetic-private",[],false,"test"],
  ["APP_USR-synthetic-private",["test_user"],true,"test_account"],
 ])("classifies saved credentials without disclosing the provider profile: %s",async(token,tags,testUser,credentialKind)=>{
  const transport=vi.fn().mockResolvedValue(Response.json({id:123,site_id:"MLA",tags,email:"private@example.invalid",access_token:token}));
  const result=await new MercadoPagoTestClient(token as string,transport).inspectTestAccount();
  expect(result).toEqual({collectorId:"123",siteId:"MLA",testUser,credentialKind});
  expect(JSON.stringify(result)).not.toContain("private");
  expect(transport).toHaveBeenCalledTimes(1);
  expect(transport.mock.calls[0][1].method).toBe("GET");
 });
 it("does not present a non-Argentine account as valid",async()=>{
  const transport=vi.fn().mockResolvedValue(Response.json({id:123,site_id:"MLB",tags:["test_user"]}));
  await expect(new MercadoPagoTestClient("TEST-synthetic",transport).inspectTestAccount()).rejects.toThrow("Argentina");
 });
 it("accepts production-API test payments only for the original authenticated APP_USR test collector",async()=>{
  const transport=vi.fn().mockImplementation(async()=>Response.json({id:123,site_id:"MLA",tags:["test_user"]}));
  const client=new MercadoPagoTestClient("APP_USR-synthetic-test-seller",transport);
  expect(await client.paymentIsTest(true,"123")).toBe(true);
  expect(await client.paymentIsTest(true,"999")).toBe(false);
  expect(await new MercadoPagoTestClient("TEST-synthetic",transport).paymentIsTest(true,"123")).toBe(false);
  transport.mockImplementation(async()=>Response.json({id:123,site_id:"MLA",tags:[]}));
  expect(await client.paymentIsTest(true,"123")).toBe(false);
  expect(transport.mock.calls.every(c=>c[0]==="https://api.mercadopago.com/users/me"&&c[1].method==="GET")).toBe(true);
 });
 it.each([undefined,null,"true",1])("does not infer the payment mode from missing or malformed evidence: %s",async mode=>{
  const transport=vi.fn();
  expect(await new MercadoPagoTestClient("APP_USR-synthetic",transport).paymentIsTest(mode,"123")).toBe(false);
  expect(transport).not.toHaveBeenCalled();
 });
 it("retains the explicit sandbox contract and retries an unavailable account verification",async()=>{
  const transport=vi.fn().mockRejectedValue(new Error("provider unavailable"));
  const client=new MercadoPagoTestClient("APP_USR-synthetic-test",transport);
  expect(await client.paymentIsTest(false,"123")).toBe(true);expect(transport).not.toHaveBeenCalled();
  await expect(client.paymentIsTest(true,"123")).rejects.toMatchObject({status:503});
 });
});
