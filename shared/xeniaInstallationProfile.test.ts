import { test } from "node:test";
import assert from "node:assert/strict";
import { createBaseInstallationProfile, installationProfileSchema, reviewInstallationProfile } from "./xeniaInstallationProfile";

test("a reusable draft needs no customer and cannot authorize production", () => {
  const base = createBaseInstallationProfile();
  const review = reviewInstallationProfile(base);
  assert.equal(base.status, "draft");
  assert.deepEqual(base.organization, { id: null, name: null });
  assert.equal(base.property.id, null);
  assert.equal(base.installation.clientId, null);
  assert.deepEqual(base.requestedModules, []);
  assert.equal(review.status, "configuration_incomplete");
  assert.equal(review.readyForProduction, false);
  assert.ok(review.configurationMissing.length > 0);
  assert.ok(review.productionRequirements.some(item => item.includes("sin operar estadías ni Caja")));
  base.requestedModules.push("lodging");
  assert.deepEqual(createBaseInstallationProfile().requestedModules, []);
});

test("filled planning identities are never treated as an installation binding or release approval", () => {
  const profile = createBaseInstallationProfile("https://control.example.test/");
  profile.organization = { id: "11111111-1111-4111-8111-111111111111", name: "Cliente ficticio" };
  profile.property = { id: "22222222-2222-4222-8222-222222222222", name: "Hotel ficticio", slug: "hotel-ficticio" };
  profile.installation = {
    clientId: "33333333-3333-4333-8333-333333333333", controlOrigin: profile.installation.controlOrigin,
    pmsOrigin: "https://hotel.example.test/", productRevision: "a".repeat(40),
  };
  profile.requestedModules = ["lodging"];
  const review = reviewInstallationProfile(profile);
  assert.equal(review.profile.installation.controlOrigin, "https://control.example.test");
  assert.equal(review.profile.installation.pmsOrigin, "https://hotel.example.test");
  assert.deepEqual(review.configurationMissing, []);
  assert.equal(review.status, "configuration_defined_execution_blocked");
  assert.equal(review.readyForProduction, false);
  assert.ok(review.productionRequirements.some(item => item.includes("no los comprueba")));
});

test("module choices describe requested scope, with dependency checks and explicit QA limits", () => {
  const profile = createBaseInstallationProfile();
  for (const requestedModules of [["unknown"], ["lodging", "lodging"], ["restaurant"]])
    assert.equal(installationProfileSchema.safeParse({ ...profile, requestedModules }).success, false);
  assert.equal(installationProfileSchema.safeParse({ ...profile, operations: { staysAndCash: true } }).success, false);
  profile.requestedModules = ["lodging", "restaurant", "spa", "events", "groups"];
  profile.operations.staysAndCash = true;
  const review = reviewInstallationProfile(profile);
  assert.equal(review.moduleReview.length, 5);
  assert.match(review.moduleReview[0].qaScope, /Caja QA/);
  assert.ok(review.moduleReview.slice(1).every(module => module.qaScope.includes("Fuera del alcance")));
  assert.ok(review.moduleReview.every(module => module.productionStatus.includes("Requiere validación")));
});

test("regional and integration choices are checked without implying operational compatibility", () => {
  const profile = createBaseInstallationProfile();
  assert.equal(installationProfileSchema.safeParse({ ...profile, regional: { ...profile.regional, timeZone: "No/Existe" } }).success, false);
  assert.equal(installationProfileSchema.safeParse({ ...profile, regional: { ...profile.regional, currencyCode: "pesos" } }).success, false);
  profile.regional = { countryCode: "UY", currencyCode: "UYU", timeZone: "America/Montevideo" };
  profile.integrations = { fiscal: "arca", channels: "channex", email: "resend", assistant: "requested" };
  assert.equal(installationProfileSchema.safeParse(profile).success, false);
  profile.integrations.fiscal = "none";
  const review = reviewInstallationProfile(profile);
  assert.ok(review.productionRequirements.some(item => item.includes("región prevista")));
  for (const phrase of ["correspondencia de habitaciones", "correo propio", "presupuesto del asistente"])
    assert.ok(review.productionRequirements.some(item => item.includes(phrase)));
  assert.equal(review.readyForProduction, false);
});

test("origins, identities and revision syntax are validated before a draft can be exported", () => {
  const profile = createBaseInstallationProfile("https://control.example.test");
  for (const pmsOrigin of ["http://hotel.example.test", "https://user:secret@hotel.example.test", "https://hotel.example.test/path", "https://hotel.example.test/?x=1", "https://hotel.example.test/#tab", "https://control.example.test"])
    assert.equal(installationProfileSchema.safeParse({ ...profile, installation: { ...profile.installation, pmsOrigin } }).success, false);
  for (const installation of [{ ...profile.installation, clientId: "not-an-id" }, { ...profile.installation, productRevision: "main" }])
    assert.equal(installationProfileSchema.safeParse({ ...profile, installation }).success, false);
});

test("the draft rejects credentials, extra privileges and unknown fields at every level", () => {
  const profile = createBaseInstallationProfile();
  for (const patch of [
    { DATABASE_URL: "postgresql://fake-only@invalid/db" }, { readyForProduction: true }, { status: "production" },
    { organization: { ...profile.organization, platformAdmin: true } },
    { property: { ...profile.property, databaseKey: "other-customer" } },
    { installation: { ...profile.installation, clientSecret: "fake-only" } },
    { integrations: { ...profile.integrations, apiKey: "fake-only" } },
    { operations: { ...profile.operations, enabled: true } },
    { regional: { ...profile.regional, taxCredential: "fake-only" } },
  ]) assert.equal(installationProfileSchema.safeParse({ ...profile, ...patch }).success, false);
});
