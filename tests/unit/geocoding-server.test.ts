import { test } from "node:test";
import assert from "node:assert/strict";
import { findPoint, pickPoint, sameStreet, searchable, searchTime, searchUrl } from "../../supabase/functions/_shared/geocoding/mapbox.ts";

const query = { street: "Rua Rui Barbosa", number: "348", neighborhood: "Centro", city: "Itatiba", state: "SP", postalCode: "13250-280" };

const feature = (extra: { number?: string; street?: string; city?: string; match?: string; confidence?: string; type?: string } = {}) => ({
  properties: {
    mapbox_id: "dXJuOm1ieGFkcjox", feature_type: extra.type ?? "address",
    coordinates: { latitude: -23.0061, longitude: -46.8392 },
    match_code: { address_number: extra.match ?? "matched", confidence: extra.confidence ?? "exact" },
    context: {
      address: { address_number: extra.number ?? "348", street_name: extra.street ?? "Rua Rui Barbosa" },
      place: { name: extra.city ?? "Itatiba" },
      country: { country_code: "br" },
    },
  },
});

test("mapa no servidor: só busca endereço com rua, número e cidade", () => {
  assert.deepEqual(searchable(query), { ...query, postalCode: "13250280" });
  assert.equal(searchable({ ...query, number: "s/n" }), null);
  assert.equal(searchable({ ...query, number: "348A" }), null);
  assert.equal(searchable({ ...query, city: " " }), null);
  assert.equal(searchable({ ...query, street: "Rua" }), null);
  assert.deepEqual(searchable({ ...query, state: "São Paulo", postalCode: "123" }), { ...query, state: null, postalCode: null });
});

test("mapa no servidor: cada parte do endereço no seu campo, só Brasil, guardável", () => {
  const url = new URL(searchUrl(searchable(query)!, "tok"));
  assert.equal(url.origin + url.pathname, "https://api.mapbox.com/search/geocode/v6/forward");
  const params = Object.fromEntries(url.searchParams);
  assert.deepEqual(params, { address_number: "348", street: "Rua Rui Barbosa", place: "Itatiba", country: "br",
    types: "address", autocomplete: "false", permanent: "true", language: "pt", limit: "5", access_token: "tok",
    neighborhood: "Centro", region: "SP", postcode: "13250280" });
});

test("mapa no servidor: mesma rua com ou sem tipo abreviado; nome maior é outra rua", () => {
  assert.ok(sameStreet("R. Rui Barbosa", "Rua Rui Barbosa"));
  assert.ok(sameStreet("Av Brasil", "Avenida Brasil"));
  assert.ok(!sameStreet("Rua das Flores", "Rua das Flores Novas"));
  assert.ok(!sameStreet("Rua Rui Barbosa", "Rua Barão de Itapura"));
});

test("mapa no servidor: só o número que existe, na mesma rua e cidade", () => {
  const point = { latitude: -23.0061, longitude: -46.8392, providerId: "dXJuOm1ieGFkcjox" };
  assert.deepEqual(pickPoint(query, { features: [feature()] }), point);
  assert.deepEqual(pickPoint(query, { features: [feature({ confidence: "medium" })] }), point);
  // The 100 that does not exist: Mapbox guesses between two numbers ("plausible"), or returns another one.
  assert.equal(pickPoint(query, { features: [feature({ match: "plausible" })] }), null);
  assert.equal(pickPoint(query, { features: [feature({ number: "340" })] }), null);
  assert.equal(pickPoint(query, { features: [feature({ confidence: "low" })] }), null);
  assert.equal(pickPoint(query, { features: [feature({ city: "Atibaia" })] }), null);
  assert.equal(pickPoint(query, { features: [feature({ street: "Rua Rui Barbosa Filho" })] }), null);
  assert.equal(pickPoint(query, { features: [feature({ type: "street" })] }), null);
  assert.deepEqual(pickPoint(query, { features: [feature({ city: "Atibaia" }), feature()] }), point);
  assert.equal(pickPoint(query, { features: "x" }), null);
  assert.equal(pickPoint(query, null), null);
});

test("mapa no servidor: lento, fora do ar ou sem tempo é só ficar sem ponto", async () => {
  const answer = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });
  assert.ok(await findPoint(query, { token: "t", timeoutMs: 1000, fetcher: answer(200, { features: [feature()] }) }));
  assert.equal(await findPoint(query, { token: "t", timeoutMs: 1000, fetcher: answer(401, {}) }), null);
  assert.equal(await findPoint(query, { token: "t", timeoutMs: 1000, fetcher: async () => { throw new Error("timeout"); } }), null);
  let called = false;
  const spy = async () => { called = true; return new Response("{}"); };
  assert.equal(await findPoint(query, { token: "t", timeoutMs: 100, fetcher: spy }), null);
  assert.equal(await findPoint({ ...query, number: "s/n" }, { token: "t", timeoutMs: 1000, fetcher: spy }), null);
  assert.equal(called, false);
  assert.equal(searchTime(0), 1500);
  assert.equal(searchTime(3000), 1000);
  assert.equal(searchTime(4500), 0);
});
