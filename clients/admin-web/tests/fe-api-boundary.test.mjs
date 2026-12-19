import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const admin = createRequire(new URL("../package.json", import.meta.url));
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
const source = new URL("../src/services/apiBoundary.ts", import.meta.url);
const { module: { unwrapJsonResponse, normalizePageResponse } } = await runnerImport(fileURLToPath(source), { configFile: false });

const platform = { surface: "platform" };

test("unwraps data including explicit null and falsy values", async () => {
  for (const data of [{ id: "1" }, null, false, 0, ""]) {
    assert.deepEqual(await unwrapJsonResponse(Response.json({ ok: true, data }), platform), data);
  }
  assert.deepEqual(await unwrapJsonResponse(Response.json({ status: "UP" }), platform), { status: "UP" });
});

test("handles no content and rejects corrupt successful responses", async () => {
  for (const response of [new Response(null, { status: 204 }), new Response(""), new Response("  ")]) {
    assert.equal(await unwrapJsonResponse(response, platform), undefined);
  }
  for (const body of ["<html>502</html>", "{"]) {
    await assert.rejects(unwrapJsonResponse(new Response(body), platform), {
      code: "INVALID_RESPONSE", status: 200, message: "服务返回格式异常，请稍后重试",
    });
  }
});

test("preserves HTTP errors and invokes session callbacks only on 401 and 403 ACCOUNT_DISABLED", async () => {
  let expired = 0;
  let disabled = 0;
  const buyer = {
    surface: "buyer",
    onUnauthorized: () => { expired++; },
    onAccountDisabled: () => { disabled++; },
  };
  for (const status of [401, 403, 409]) {
    const response = Response.json({ code: "NEW_CODE", message: "server detail" }, { status });
    await assert.rejects(unwrapJsonResponse(response, buyer), { code: "NEW_CODE", status, message: "server detail" });
  }
  for (const surface of ["buyer", "merchant", "platform"]) {
    const response500 = Response.json(
      { code: "INTERNAL_ERROR", message: "DB connection refused at java.sql.SQLException" },
      { status: 500 },
    );
    await assert.rejects(unwrapJsonResponse(response500, { ...buyer, surface }), {
      code: "INTERNAL_ERROR",
      status: 500,
      message: "服务暂时不可用，请稍后重试",
    });
  }
  assert.equal(expired, 1);
  assert.equal(disabled, 0);
  await assert.rejects(
    unwrapJsonResponse(
      Response.json({ code: "ACCOUNT_DISABLED", message: "disabled" }, { status: 403 }),
      buyer,
    ),
    { code: "ACCOUNT_DISABLED", status: 403 },
  );
  assert.equal(expired, 1);
  assert.equal(disabled, 1);
  for (const body of ["<html>Bad gateway</html>", ""]) {
    await assert.rejects(unwrapJsonResponse(new Response(body, { status: 502 }), buyer), {
      code: "", status: 502, message: "服务暂时不可用，请稍后重试",
    });
  }
});

test("preserves merchant rate-limit behavior and the server code when supplied", async () => {
  for (const [body, code] of [[{}, "RATE_LIMITED"], [{ code: "  " }, "RATE_LIMITED"], [{ code: " SERVER_LIMIT " }, "SERVER_LIMIT"]]) {
    const merchant = { surface: "merchant", fallbackRateLimitCode: true };
    await assert.rejects(unwrapJsonResponse(Response.json(body, { status: 429 }), merchant), { code, status: 429 });
  }
  await assert.rejects(unwrapJsonResponse(Response.json({}, { status: 429 }), platform), { code: "", status: 429 });
});

test("supports json-only response doubles", async () => {
  const mock = { ok: true, status: 200, json: async () => ({ data: null }) };
  assert.equal(await unwrapJsonResponse(mock, platform), null);
  const invalid = { ...mock, json: async () => JSON.parse("<html>") };
  await assert.rejects(unwrapJsonResponse(invalid, platform), { code: "INVALID_RESPONSE", status: 200 });
  await assert.rejects(unwrapJsonResponse({ ...invalid, ok: false, status: 500 }, platform), { code: "", status: 500 });
});

test("normalizes paged, unpaged and malformed query responses", () => {
  for (const [raw, items, nextCursor] of [
    [{ items: [1, 2], nextCursor: "c1" }, [1, 2], "c1"],
    [{ items: [1], nextCursor: "" }, [1], null],
    [{ items: [1], nextCursor: 123 }, [1], null],
    [[1, 2], [1, 2], null],
    ...[{ items: "bad" }, {}, null, undefined].map(raw => [raw, [], null]),
  ]) assert.deepEqual(normalizePageResponse(raw), { items, nextCursor });
});

test("platform, merchant and buyer clients preserve their 401 session rules", async t => {
  const tokens = new Map();
  const expired = [];
  const originals = ["sessionStorage", "window"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  t.after(() => {
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
    getItem: key => tokens.get(key) ?? null,
    removeItem: key => tokens.delete(key),
  } });
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    dispatchEvent: event => expired.push(event.type),
  } });
  const load = async path => (await runnerImport(fileURLToPath(new URL(path, source)), { configFile: false })).module;
  const { api } = await load("./api.ts");
  const { httpClient } = await load("./httpClient.ts");
  const merchantRequest = path => httpClient.request(path, {}, { surface: "merchant" });
  const { storefrontApi } = await load("../pages/storefront/storefrontApi.ts");
  const { fetchShopSafe } = await load("../queries/platform/platformMerchantsQueries.ts");
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response("Unauthorized", { status: 401 }));
  await assert.rejects(storefrontApi.loadShop("m"), { status: 401 });
  await assert.rejects(api.login("buyer_bad", "wrong"), { status: 401 });
  await assert.rejects(api.me(), { status: 401 });
  await assert.rejects(merchantRequest("/api/me"), { status: 401 });
  assert.deepEqual(expired, []);
  for (const [request, key] of [
    [() => api.me(), "yifulu.market.console.token"],
    [() => merchantRequest("/api/me"), "market.console.token"],
    [() => storefrontApi.loadShop("m"), "market.console.token"],
  ]) {
    tokens.set(key, "expired");
    await assert.rejects(request(), { status: 401 });
    assert.equal(tokens.has(key), false);
  }
  assert.deepEqual(expired, Array(3).fill("market-auth-expired"));

  const degraded = { status: "DEGRADED", liveMode: true, testPayments: false, enabledScenes: ["WHOLESALE"] };
  fetch.mock.mockImplementation(async () => Response.json({ data: degraded }, { status: 503 }));
  assert.deepEqual(await api.health(), degraded);
  fetch.mock.mockImplementation(async () => new Response("Unavailable", { status: 503 }));
  await assert.rejects(api.health(), { status: 503 });
  fetch.mock.mockImplementation(async () => Response.json({ data: null }));
  assert.equal(await storefrontApi.loadShop("m"), null);
  assert.equal(await fetchShopSafe("m", "platform"), null);
});

test("aborted error bodies preserve the abort and skip session expiration", async () => {
  for (const [status, cause] of [[401, new DOMException("aborted", "AbortError")], [500, { name: "AbortError" }]]) {
    const response = { status, ok: false, text: async () => { throw cause; } };
    let expired = false;
    await assert.rejects(unwrapJsonResponse(response, { ...platform, onUnauthorized: () => { expired = true; } }),
      error => error === cause);
    assert.equal(expired, false);
  }
});

test("an inherited data property does not constitute an envelope", async () => {
  const body = Object.assign(Object.create({ data: "inherited" }), { id: "1" });
  assert.equal(await unwrapJsonResponse({ status: 200, ok: true, json: async () => body }, platform), body);
});

test("storefront catalog and buyer queries normalize every page before following a cursor", async t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: { getItem: () => null } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "sessionStorage", original);
    else delete globalThis.sessionStorage;
  });
  const modulePath = new URL("../pages/storefront/storefrontApi.ts", source);
  const { module: { storefrontApi } } = await runnerImport(fileURLToPath(modulePath), { configFile: false });
  const fetch = t.mock.method(globalThis, "fetch");
  const loadCatalogPage = () => storefrontApi.loadCatalogPage();
  for (const lastPage of [[{ id: "b" }], { items: [{ id: "b" }], nextCursor: 42 }]) {
    const cursors = [];
    fetch.mock.mockImplementation(async path => {
      cursors.push(new URL(path, "http://localhost").searchParams.get("cursor"));
      return Response.json({ data: lastPage });
    });
    const page = await loadCatalogPage();
    assert.deepEqual(page.items, [{ id: "b" }]);
    assert.equal(page.nextCursor, null);
    assert.deepEqual(cursors, [null]);
  }
  for (const lastPage of [[{ id: "b" }], { items: [{ id: "b" }], nextCursor: 42 }]) {
    const requestedUrls = [];
    fetch.mock.mockImplementation(async path => {
      requestedUrls.push(new URL(path, "http://localhost"));
      return Response.json({
        data: requestedUrls.length === 1 ? { items: [{ id: "a" }], nextCursor: "next" } : lastPage,
      });
    });
    const first = await storefrontApi.loadBuyerPage("orders", { enrich: true });
    assert.deepEqual(first, { items: [{ id: "a" }], nextCursor: "next" });
    const second = await storefrontApi.loadBuyerPage("orders", { enrich: true, cursor: first.nextCursor });
    assert.deepEqual(second, { items: [{ id: "b" }], nextCursor: null });
    assert.equal(requestedUrls[0].searchParams.get("view"), "orders");
    assert.equal(requestedUrls[0].searchParams.get("enrich"), "true");
    assert.equal(requestedUrls[0].searchParams.get("cursor"), null);
    assert.equal(requestedUrls[1].searchParams.get("cursor"), "next");
  }
});

test("storefront buyer and catalog queries return a single page with nextCursor and remove 50-page collector", async t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: { getItem: () => null } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "sessionStorage", original);
    else delete globalThis.sessionStorage;
  });
  const modulePath = new URL("../pages/storefront/storefrontApi.ts", source);
  const { module: { storefrontApi } } = await runnerImport(fileURLToPath(modulePath), { configFile: false });
  assert.equal("loadBuyerView" in storefrontApi, false);
  const fetch = t.mock.method(globalThis, "fetch");

  let calls = 0;
  let capturedUrl = null;
  fetch.mock.mockImplementation(async path => {
    calls += 1;
    capturedUrl = new URL(path, "http://localhost");
    return Response.json({
      data: {
        items: [{ id: `row_${calls}`, title: `T${calls}`, merchantName: "M" }],
        nextCursor: "cur_1",
      },
    });
  });
  const page = await storefrontApi.loadBuyerPage("orders", { enrich: true, cursor: "cur_0" });
  assert.equal(calls, 1);
  assert.equal(page.items.length, 1);
  assert.equal(page.nextCursor, "cur_1");
  assert.equal(capturedUrl.searchParams.get("scope"), "buyer");
  assert.equal(capturedUrl.searchParams.get("view"), "orders");
  assert.equal(capturedUrl.searchParams.get("enrich"), "true");
  assert.equal(capturedUrl.searchParams.get("cursor"), "cur_0");

  let catalogCalls = 0;
  fetch.mock.mockImplementation(async () => {
    catalogCalls += 1;
    return Response.json({
      data: {
        items: [{ id: `cat_${catalogCalls}`, title: `C${catalogCalls}`, merchantName: "M" }],
        nextCursor: "cur_next_page",
      },
    });
  });
  const firstCatalogPage = await storefrontApi.loadCatalogPage();
  assert.equal(catalogCalls, 1);
  assert.equal(firstCatalogPage.items.length, 1);
  assert.equal(firstCatalogPage.nextCursor, "cur_next_page");
});
