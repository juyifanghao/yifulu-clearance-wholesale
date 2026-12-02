import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const admin = createRequire(
  new URL("../../clients/admin-web/package.json", import.meta.url),
);
const { runnerImport, createServer, createServerModuleRunner } = await import(
  pathToFileURL(admin.resolve("vite"))
);

const srcRoot = new URL("../../clients/admin-web/src/", import.meta.url);
const srcPath = (rel) => fileURLToPath(new URL(rel, srcRoot));

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function installBrowserEnv(t) {
  const storage = new Map();
  const dispatchedEvents = [];
  const createdUrls = [];
  const revokedUrls = [];
  let blobSeq = 0;

  const originalEnvLive = process.env.VITE_LIVE_MODE;
  process.env.VITE_LIVE_MODE = "true";

  const globalDescriptors = ["sessionStorage", "window"].map((key) => [
    key,
    Object.getOwnPropertyDescriptor(globalThis, key),
  ]);
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: (key) => storage.delete(key),
      clear: () => storage.clear(),
    },
  });

  const historyCalls = { push: [], replace: [] };
  const fakeWindow = {
    location: { hash: "" },
    history: {
      pushState: (_state, _title, url) => {
        historyCalls.push.push(url);
        fakeWindow.location.hash = String(url);
      },
      replaceState: (_state, _title, url) => {
        historyCalls.replace.push(url);
        fakeWindow.location.hash = String(url);
      },
    },
    dispatchEvent: (event) => {
      dispatchedEvents.push(event.type);
      return true;
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: fakeWindow,
  });

  URL.createObjectURL = () => {
    blobSeq += 1;
    const url = `blob:test-${blobSeq}`;
    createdUrls.push(url);
    return url;
  };
  URL.revokeObjectURL = (url) => {
    revokedUrls.push(url);
  };

  t.after(() => {
    if (originalEnvLive === undefined) {
      delete process.env.VITE_LIVE_MODE;
    } else {
      process.env.VITE_LIVE_MODE = originalEnvLive;
    }
    for (const [key, descriptor] of globalDescriptors) {
      if (descriptor) {
        Object.defineProperty(globalThis, key, descriptor);
      } else {
        delete globalThis[key];
      }
    }
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  return {
    storage,
    dispatchedEvents,
    createdUrls,
    revokedUrls,
    historyCalls,
    window: fakeWindow,
  };
}

async function createSharedApiModules(t) {
  const server = await createServer({
    configFile: false,
    logLevel: "silent",
    server: { middlewareMode: true, ws: false },
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
  });
  const runner = createServerModuleRunner(server.environments.ssr);
  t.after(async () => {
    await runner.close();
    await server.close();
  });
  const apiMod = await runner.import(srcPath("services/api.ts"));
  const merchantMod = await runner.import(
    srcPath("pages/merchant/merchantApi.ts"),
  );
  const storefrontMod = await runner.import(
    srcPath("pages/storefront/storefrontApi.ts"),
  );
  return { apiMod, merchantMod, storefrontMod };
}

test("services/api.ts: sessionEpoch increments on session clear/login/logout/401 and guards stale order media & inflight cleanup", async (t) => {
  const env = installBrowserEnv(t);
  const { apiMod } = await createSharedApiModules(t);
  const { api, getSessionEpoch } = apiMod;

  assert.equal(api.isLive(), true);
  const startEpoch = getSessionEpoch();

  const fetchMock = t.mock.method(globalThis, "fetch");

  // 1. Login increments sessionEpoch
  fetchMock.mock.mockImplementationOnce(async () =>
    Response.json({ data: { token: "tok_A", user: { id: "u_A" } } }),
  );
  await api.login("userA", "secret");
  const epochA = getSessionEpoch();
  assert.equal(epochA, startEpoch + 1);
  assert.equal(api.hasSession(), true);

  // 2. Start order media fetch in session A (remains pending)
  const deferredA = createDeferred();
  const deferredB = createDeferred();
  let mediaFetchCount = 0;
  fetchMock.mock.mockImplementation(async (url) => {
    const href = String(url);
    if (href.includes("/api/auth/login")) {
      return Response.json({ data: { token: "tok_B", user: { id: "u_B" } } });
    }
    if (href.includes("/api/order-media/ord_1/ev_1")) {
      mediaFetchCount += 1;
      return mediaFetchCount === 1 ? deferredA.promise : deferredB.promise;
    }
    throw new Error(`Unexpected fetch: ${href}`);
  });

  const promiseA = api.fetchOrderMediaObjectUrl("ord_1", "ev_1");
  assert.equal(mediaFetchCount, 1);

  // 3. Switch session to Account B while A's media request is in flight
  await api.login("userB", "secret");
  const epochB = getSessionEpoch();
  assert.equal(epochB, epochA + 1);

  // 4. Account B starts its own order media fetch for the same order+evidence key
  const promiseB1 = api.fetchOrderMediaObjectUrl("ord_1", "ev_1");
  assert.equal(mediaFetchCount, 2);

  // 5. Account A's stale request now resolves; it MUST discard blob without createObjectURL
  //    AND its finally MUST NOT delete Account B's inflight entry!
  deferredA.resolve(new Response(new Blob(["img-a"], { type: "image/png" })));
  const resultA = await promiseA;
  assert.equal(resultA, undefined);
  assert.equal(env.createdUrls.length, 0);
  assert.equal(api.getCachedOrderMediaUrl("ord_1", "ev_1"), undefined);

  // 6. Another concurrent call in Account B MUST reuse promiseB1 (no 3rd fetch!)
  const promiseB2 = api.fetchOrderMediaObjectUrl("ord_1", "ev_1");
  assert.equal(mediaFetchCount, 2);

  // 7. Account B's request resolves -> both callers get B's blob URL and cache is populated
  deferredB.resolve(new Response(new Blob(["img-b"], { type: "image/png" })));
  const [resultB1, resultB2] = await Promise.all([promiseB1, promiseB2]);
  assert.equal(resultB1, "blob:test-1");
  assert.equal(resultB2, "blob:test-1");
  assert.equal(api.getCachedOrderMediaUrl("ord_1", "ev_1"), "blob:test-1");

  // 8. clearSession increments epoch and revokes cached blob URL
  api.clearSession();
  assert.equal(getSessionEpoch(), epochB + 1);
  assert.deepEqual(env.revokedUrls, ["blob:test-1"]);
  assert.equal(api.getCachedOrderMediaUrl("ord_1", "ev_1"), undefined);
});

test("services/api.ts: uploadEvidence, fetchEvidenceObjectUrl, and cacheEvidenceUrl guard against cross-session poisoning", async (t) => {
  const env = installBrowserEnv(t);
  const { apiMod } = await createSharedApiModules(t);
  const { api, getSessionEpoch } = apiMod;

  const fetchMock = t.mock.method(globalThis, "fetch");

  // Login Account A
  fetchMock.mock.mockImplementationOnce(async () =>
    Response.json({ data: { token: "tok_A", user: { id: "u_A" } } }),
  );
  await api.login("userA", "pw");
  const epochA = getSessionEpoch();

  // 1. uploadEvidence in session A completes after session clears -> must NOT create or cache blob URL
  const uploadStarted = createDeferred();
  const uploadDeferred = createDeferred();
  fetchMock.mock.mockImplementationOnce(async () => {
    uploadStarted.resolve();
    return uploadDeferred.promise;
  });
  const file = new File([new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4, 5])], "a.png", {
    type: "image/png",
  });
  const uploadPromise = api.uploadEvidence(file, "PRODUCT");
  await uploadStarted.promise;
  api.clearSession();
  uploadDeferred.resolve(Response.json({ data: { id: "ev_stale_upload" } }));
  const uploaded = await uploadPromise;
  assert.equal(uploaded.id, "ev_stale_upload");
  assert.equal(env.createdUrls.length, 0);
  assert.equal(api.getCachedEvidenceUrl("ev_stale_upload"), undefined);

  // 2. cacheEvidenceUrl with stale expectedEpoch revokes immediately and does not store
  api.cacheEvidenceUrl("ev_old", "blob:stale-direct", epochA);
  assert.deepEqual(env.revokedUrls, ["blob:stale-direct"]);
  assert.equal(api.getCachedEvidenceUrl("ev_old"), undefined);

  // 3. fetchEvidenceObjectUrl rejects with AbortError and never creates blob URL if session changes in flight
  fetchMock.mock.mockImplementationOnce(async () =>
    Response.json({ data: { token: "tok_B", user: { id: "u_B" } } }),
  );
  await api.login("userB", "pw");
  const evDeferred = createDeferred();
  fetchMock.mock.mockImplementationOnce(async () => evDeferred.promise);
  const evPromise = api.fetchEvidenceObjectUrl("ev_inflight");
  api.clearSession();
  evDeferred.resolve(new Response(new Blob(["secret"], { type: "image/png" })));
  await assert.rejects(evPromise, (err) => err?.name === "AbortError");
  assert.equal(env.createdUrls.length, 0);

  // 4. Stale 401 from superseded session A does NOT clear newly logged-in session B
  env.dispatchedEvents.length = 0;
  fetchMock.mock.mockImplementationOnce(async () =>
    Response.json({ data: { token: "tok_C", user: { id: "u_C" } } }),
  );
  await api.login("userC", "pw");
  const stale401 = createDeferred();
  fetchMock.mock.mockImplementation(async (url) => {
    if (String(url).includes("/api/auth/login")) {
      return Response.json({ data: { token: "tok_D", user: { id: "u_D" } } });
    }
    return stale401.promise;
  });
  const staleMeReq = api.me();
  await api.login("userD", "pw");
  const epochD = getSessionEpoch();
  stale401.resolve(Response.json({ code: "UNAUTHORIZED" }, { status: 401 }));
  await assert.rejects(staleMeReq, { status: 401 });
  assert.equal(api.hasSession(), true);
  assert.equal(getSessionEpoch(), epochD);
  assert.deepEqual(env.dispatchedEvents, []);
});

test("services/api.ts: command() late 200 and late 4xx from session A do NOT delete session B pending idempotency key", async (t) => {
  installBrowserEnv(t);
  const { apiMod } = await createSharedApiModules(t);
  const { api } = apiMod;

  const fetchMock = t.mock.method(globalThis, "fetch");

  for (const staleOutcome of ["200", "409"]) {
    const deferredA = createDeferred();
    const capturedKeys = [];
    let callIdx = 0;

    fetchMock.mock.mockImplementation(async (_url, init) => {
      const headers = new Headers(init?.headers);
      const idemKey = headers.get("Idempotency-Key");
      callIdx += 1;
      if (callIdx === 1) {
        capturedKeys.push({ phase: "A", key: idemKey });
        return deferredA.promise;
      }
      if (callIdx === 2) {
        // Session B first attempt hits transient 503 -> keyB stays pending
        capturedKeys.push({ phase: "B1", key: idemKey });
        return Response.json(
          { code: "SERVICE_UNAVAILABLE", message: "retry" },
          { status: 503 },
        );
      }
      if (callIdx === 3) {
        // Session B retry after A's late response -> MUST still carry keyB!
        capturedKeys.push({ phase: "B2", key: idemKey });
        return Response.json({ data: { ok: true } });
      }
      throw new Error(`Unexpected callIdx=${callIdx}`);
    });

    const payload = { orderId: `ord_${staleOutcome}`, reason: "buyer cancel" };
    const reqA = api.runCommand("order.cancel", payload);

    // Session switches before A settles
    api.clearSession();

    // Session B sends same command+payload and encounters 503 (keeps keyB pending)
    await assert.rejects(api.runCommand("order.cancel", payload), {
      status: 503,
    });

    // Now Session A's late response settles with 200 or 409
    if (staleOutcome === "200") {
      deferredA.resolve(Response.json({ data: { stale: true } }));
      await reqA;
    } else {
      deferredA.resolve(
        Response.json({ code: "CONFLICT", message: "stale" }, { status: 409 }),
      );
      await assert.rejects(reqA, { status: 409 });
    }

    // Session B retries -> MUST reuse B1's Idempotency-Key!
    await api.runCommand("order.cancel", payload);

    assert.equal(capturedKeys.length, 3);
    assert.notEqual(capturedKeys[0].key, capturedKeys[1].key);
    assert.equal(
      capturedKeys[2].key,
      capturedKeys[1].key,
      `late ${staleOutcome} from session A must not delete session B pending key`,
    );
  }
});

test("merchantApi.ts: session reset clears unavailableEvidenceIds, guards in-flight races, and 401 synchronizes api.clearSession", async (t) => {
  const env = installBrowserEnv(t);
  const { apiMod, merchantMod } = await createSharedApiModules(t);
  const { api, getSessionEpoch } = apiMod;
  const {
    merchantRequest,
    resolveCurrentMerchantId,
    fetchAuthorizedEvidenceUrl,
  } = merchantMod;

  const fetchMock = t.mock.method(globalThis, "fetch");

  // Login as Account A
  fetchMock.mock.mockImplementationOnce(async () =>
    Response.json({ data: { token: "tok_A", user: { id: "u_A" } } }),
  );
  await api.login("merchantA", "pw");

  // 1. Account A gets 403 for ev_shared -> cached in unavailableEvidenceIds (no 2nd fetch in session A)
  let evFetchCalls = 0;
  fetchMock.mock.mockImplementation(async (url) => {
    const href = String(url);
    if (href.includes("/api/evidence/ev_shared")) {
      evFetchCalls += 1;
      if (evFetchCalls === 1) {
        return new Response("Forbidden", { status: 403 });
      }
      return new Response(new Blob(["img-b"], { type: "image/png" }));
    }
    if (href.includes("/api/auth/login")) {
      return Response.json({ data: { token: "tok_B", user: { id: "u_B" } } });
    }
    throw new Error(`Unexpected fetch: ${href}`);
  });

  assert.equal(await fetchAuthorizedEvidenceUrl("ev_shared"), null);
  assert.equal(evFetchCalls, 1);
  assert.equal(await fetchAuthorizedEvidenceUrl("ev_shared"), null);
  assert.equal(evFetchCalls, 1);

  // 2. api.clearSession() resets unavailableEvidenceIds -> Account B CAN fetch ev_shared!
  api.clearSession();
  await api.login("merchantB", "pw");
  const urlForB = await fetchAuthorizedEvidenceUrl("ev_shared");
  assert.equal(urlForB, "blob:test-1");
  assert.equal(evFetchCalls, 2);

  // 3. In-flight session reset revokes & drops stale blob URL if fetchEvidenceObjectUrl resolves after epoch shift
  const directSpy = t.mock.method(
    api,
    "fetchEvidenceObjectUrl",
    async () => {
      api.clearSession();
      return "blob:stale-merchant-ev";
    },
  );
  const staleRes = await fetchAuthorizedEvidenceUrl("ev_race_revoke");
  assert.equal(staleRes, null);
  assert.ok(env.revokedUrls.includes("blob:stale-merchant-ev"));
  assert.equal(api.getCachedEvidenceUrl("ev_race_revoke"), undefined);
  directSpy.mock.restore();

  // 4. Stale 403 error arriving AFTER session switch does NOT poison Account C's unavailableEvidenceIds
  await api.login("merchantC", "pw");
  const staleErrDeferred = createDeferred();
  let evPoisonCalls = 0;
  fetchMock.mock.mockImplementation(async (url) => {
    const href = String(url);
    if (href.includes("/api/evidence/ev_poison")) {
      evPoisonCalls += 1;
      if (evPoisonCalls === 1) return staleErrDeferred.promise;
      return new Response(new Blob(["ok-d"], { type: "image/png" }));
    }
    if (href.includes("/api/auth/login")) {
      return Response.json({ data: { token: "tok_D", user: { id: "u_D" } } });
    }
    throw new Error(`Unexpected fetch: ${href}`);
  });
  const pendingPoison = fetchAuthorizedEvidenceUrl("ev_poison");
  await api.login("merchantD", "pw");
  staleErrDeferred.resolve(new Response("Forbidden", { status: 403 }));
  assert.equal(await pendingPoison, null);
  const urlForD = await fetchAuthorizedEvidenceUrl("ev_poison");
  assert.equal(urlForD, "blob:test-2");
  assert.equal(evPoisonCalls, 2);

  // 5. AbortError in the SAME session does NOT poison unavailableEvidenceIds
  let evAbortCalls = 0;
  fetchMock.mock.mockImplementation(async (url) => {
    const href = String(url);
    if (href.includes("/api/evidence/ev_abort")) {
      evAbortCalls += 1;
      if (evAbortCalls === 1) {
        const err = new Error("Aborted");
        err.name = "AbortError";
        throw err;
      }
      return new Response(new Blob(["ok-retry"], { type: "image/png" }));
    }
    throw new Error(`Unexpected fetch: ${href}`);
  });
  assert.equal(await fetchAuthorizedEvidenceUrl("ev_abort"), null);
  assert.equal(await fetchAuthorizedEvidenceUrl("ev_abort"), "blob:test-3");
  assert.equal(evAbortCalls, 2);

  // 6. resolveCurrentMerchantId does NOT write stale merchantId after token/session switch
  const meDeferredA = createDeferred();
  let meCalls = 0;
  fetchMock.mock.mockImplementation(async (url) => {
    const href = String(url);
    if (href.includes("/api/me")) {
      meCalls += 1;
      if (meCalls === 1) return meDeferredA.promise;
      return Response.json({
        data: { id: "u_E", merchants: [{ id: "m_E" }] },
      });
    }
    if (href.includes("/api/auth/login")) {
      return Response.json({ data: { token: "tok_E", user: { id: "u_E" } } });
    }
    throw new Error(`Unexpected fetch: ${href}`);
  });

  const staleMerchantReq = resolveCurrentMerchantId();
  await api.login("merchantE", "pw");
  meDeferredA.resolve(
    Response.json({ data: { id: "u_D", merchants: [{ id: "m_D" }] } }),
  );
  assert.equal(await staleMerchantReq, "");
  assert.equal(await resolveCurrentMerchantId(), "m_E");
  assert.equal(meCalls, 2);
  // Cached hit for tok_E does not re-fetch
  assert.equal(await resolveCurrentMerchantId(), "m_E");
  assert.equal(meCalls, 2);

  // 7. 401 in merchantRequest synchronizes api.clearSession() (bumps epoch, clears caches & tokens, dispatches event)
  env.dispatchedEvents.length = 0;
  env.storage.set("market.console.token", "legacy_tok");
  const epochBefore401 = getSessionEpoch();
  fetchMock.mock.mockImplementationOnce(async () =>
    Response.json({ code: "UNAUTHORIZED", message: "expired" }, { status: 401 }),
  );
  await assert.rejects(merchantRequest("/api/me"), { status: 401 });
  assert.equal(api.hasSession(), false);
  assert.equal(getSessionEpoch(), epochBefore401 + 1);
  assert.equal(env.storage.has("yifulu.market.console.token"), false);
  assert.equal(env.storage.has("market.console.token"), false);
  assert.deepEqual(env.dispatchedEvents, ["market-auth-expired"]);

  // 8. Stale 401 from superseded session does NOT wipe newly logged-in session
  env.dispatchedEvents.length = 0;
  fetchMock.mock.mockImplementationOnce(async () =>
    Response.json({ data: { token: "tok_F", user: { id: "u_F" } } }),
  );
  await api.login("merchantF", "pw");
  const stale401Deferred = createDeferred();
  fetchMock.mock.mockImplementation(async (url) => {
    if (String(url).includes("/api/auth/login")) {
      return Response.json({ data: { token: "tok_G", user: { id: "u_G" } } });
    }
    return stale401Deferred.promise;
  });
  const staleReq = merchantRequest("/api/me");
  await api.login("merchantG", "pw");
  const epochG = getSessionEpoch();
  stale401Deferred.resolve(
    Response.json({ code: "UNAUTHORIZED" }, { status: 401 }),
  );
  await assert.rejects(staleReq, { status: 401 });
  assert.equal(api.hasSession(), true);
  assert.equal(getSessionEpoch(), epochG);
  assert.deepEqual(env.dispatchedEvents, []);
});

test("storefrontApi.ts: catalog caches stay bounded (LRU eviction) and pendingStorefrontCommandKeys resists stale deletion", async (t) => {
  const env = installBrowserEnv(t);
  const { apiMod, storefrontMod } = await createSharedApiModules(t);
  const { api } = apiMod;
  const {
    MAX_CATALOG_CACHE_ENTRIES,
    rememberCatalogItems,
    getCachedListingImage,
    getCachedListingMeta,
    storefrontApi,
  } = storefrontMod;

  assert.equal(MAX_CATALOG_CACHE_ENTRIES, 500);

  // 1. Insert MAX + 20 items -> oldest 20 evicted, newest 500 retained
  const batch = [];
  for (let i = 0; i < MAX_CATALOG_CACHE_ENTRIES + 20; i += 1) {
    batch.push({
      id: `lot-${i}`,
      scene: "WHOLESALE",
      title: `商品-${i}`,
      merchantName: `商家-${i}`,
      sellerType: "MERCHANT",
      images: [`img-${i}`],
    });
  }
  rememberCatalogItems(batch);

  assert.equal(getCachedListingImage("lot-0"), "");
  assert.equal(getCachedListingMeta("lot-0"), undefined);
  assert.equal(getCachedListingImage("lot-19"), "");
  assert.equal(getCachedListingMeta("lot-19"), undefined);
  assert.equal(getCachedListingImage("lot-20"), "img-20");
  assert.equal(getCachedListingMeta("lot-20")?.title, "商品-20");
  assert.equal(
    getCachedListingImage(`lot-${MAX_CATALOG_CACHE_ENTRIES + 19}`),
    `img-${MAX_CATALOG_CACHE_ENTRIES + 19}`,
  );

  // Refresh lot-20 recency, then insert 1 new CLEARANCE item -> lot-21 evicted while lot-20 survives
  rememberCatalogItems([batch[20]]);
  rememberCatalogItems([
    {
      id: "lot-extra",
      scene: "CLEARANCE",
      title: "新清仓商品",
      merchantName: "新商家",
      disclosure: { images: ["img-extra"] },
    },
  ]);
  assert.equal(getCachedListingImage("lot-20"), "img-20");
  assert.equal(getCachedListingImage("lot-21"), "");
  assert.equal(getCachedListingMeta("lot-21"), undefined);
  assert.equal(getCachedListingImage("lot-extra"), "img-extra");

  // 2. pendingStorefrontCommandKeys protects Session B's pending key from Session A's late 200 & 409
  const fetchMock = t.mock.method(globalThis, "fetch");
  for (const staleOutcome of ["200", "409"]) {
    const deferredA = createDeferred();
    const seenKeys = [];
    let call = 0;

    fetchMock.mock.mockImplementation(async (_url, init) => {
      const headers = new Headers(init?.headers);
      const idemKey = headers.get("Idempotency-Key");
      call += 1;
      if (call === 1) {
        seenKeys.push({ phase: "A", key: idemKey });
        return deferredA.promise;
      }
      if (call === 2) {
        seenKeys.push({ phase: "B1", key: idemKey });
        return Response.json(
          { code: "TEMPORARY_ERROR", message: "retry" },
          { status: 503 },
        );
      }
      if (call === 3) {
        seenKeys.push({ phase: "B2", key: idemKey });
        return Response.json({ data: { id: "ord_ok" } });
      }
      throw new Error(`Unexpected call=${call}`);
    });

    const payload = { orderId: `sf_ord_${staleOutcome}`, reason: "cancel" };
    const reqA = storefrontApi.runCommand("order.cancel", payload);

    // Session reset clears storefront pending command keys via registered listener
    api.clearSession();

    // Session B starts same command+payload and hits 503 so keyB remains pending
    await assert.rejects(storefrontApi.runCommand("order.cancel", payload), {
      status: 503,
    });

    // Session A's stale request finishes with 200 or 409
    if (staleOutcome === "200") {
      deferredA.resolve(Response.json({ data: { stale: true } }));
      await reqA;
    } else {
      deferredA.resolve(
        Response.json({ code: "CONFLICT", message: "stale" }, { status: 409 }),
      );
      await assert.rejects(reqA, { status: 409 });
    }

    // Session B retries -> MUST keep keyB!
    await storefrontApi.runCommand("order.cancel", payload);

    assert.equal(seenKeys.length, 3);
    assert.notEqual(seenKeys[0].key, seenKeys[1].key);
    assert.equal(
      seenKeys[2].key,
      seenKeys[1].key,
      `storefront late ${staleOutcome} must not delete session B pending key`,
    );
  }

  // 3. storefrontApi.fetchOrderMediaObjectUrl aborts without creating blob URL if session changes mid-flight
  env.storage.set("yifulu.market.console.token", "tok_buyer_1");
  const mediaDeferred = createDeferred();
  fetchMock.mock.mockImplementationOnce(async () => mediaDeferred.promise);
  const mediaPromise = storefrontApi.fetchOrderMediaObjectUrl("ord_sf_1", "img_1");
  api.clearSession();
  mediaDeferred.resolve(new Response(new Blob(["sf-img"], { type: "image/png" })));
  await assert.rejects(mediaPromise, (err) => err?.name === "AbortError");
  assert.equal(env.createdUrls.length, 0);
});

test("storefrontRouting.ts: parses hashes, decodes malformed segments safely, builds buyer hashes, and updates history idempotently", async (t) => {
  const env = installBrowserEnv(t);
  const { module: routing } = await runnerImport(
    srcPath("pages/storefront/storefrontRouting.ts"),
    { configFile: false },
  );
  const {
    safeDecode,
    buyerTabFromSegment,
    buyerTabToHashSegment,
    buildBuyerHash,
    parseStorefrontHash,
    pushStorefrontHash,
    replaceStorefrontHash,
  } = routing;

  // safeDecode
  assert.equal(safeDecode("lot%20123"), "lot 123");
  assert.equal(safeDecode("m%2F001"), "m/001");
  assert.equal(safeDecode("%E4%B9%89%E4%B9%8C"), "义乌");
  assert.equal(safeDecode("%E0%A4%A"), "%E0%A4%A");
  assert.equal(safeDecode("%ZZ"), "%ZZ");

  // buyerTabFromSegment & buyerTabToHashSegment & buildBuyerHash
  assert.equal(buyerTabFromSegment("orders"), "orders");
  assert.equal(buyerTabFromSegment("inquiries"), "quotes");
  assert.equal(buyerTabFromSegment("quotes"), "quotes");
  assert.equal(buyerTabFromSegment("aftersales"), "aftersales");
  assert.equal(buyerTabFromSegment("invoices"), "invoices");
  assert.equal(buyerTabFromSegment("addresses"), "addresses");
  assert.equal(buyerTabFromSegment("unknown"), null);
  assert.equal(buyerTabFromSegment(""), null);

  assert.equal(buyerTabToHashSegment("quotes"), "inquiries");
  assert.equal(buyerTabToHashSegment("orders"), "orders");
  assert.equal(buildBuyerHash("quotes"), "#market/buyer/inquiries");
  assert.equal(buildBuyerHash("aftersales"), "#market/buyer/aftersales");
  assert.equal(buildBuyerHash("invoices"), "#market/buyer/invoices");
  assert.equal(buildBuyerHash("addresses"), "#market/buyer/addresses");

  // parseStorefrontHash workspace exclusions -> null
  for (const ws of ["#merchant", "#supplier", "#platform", " #merchant "]) {
    assert.equal(parseStorefrontHash(ws), null);
  }

  // parseStorefrontHash market fallbacks
  for (const marketHash of [
    "",
    "   ",
    "#",
    "#market",
    "#buyer",
    "#something-else",
    "#market/product/",
    "#market/product/%20%20",
    "#market/shop/",
    "#market/unknown/foo",
  ]) {
    assert.deepEqual(parseStorefrontHash(marketHash), { view: "market" });
  }

  // parseStorefrontHash product & shop with encoding, malformed encoding, and query params
  assert.deepEqual(parseStorefrontHash("#market/product/lot%20001?src=home"), {
    view: "product",
    listingId: "lot 001",
  });
  assert.deepEqual(parseStorefrontHash("#market/product/%E0%A4%A?x=1"), {
    view: "product",
    listingId: "%E0%A4%A",
  });
  assert.deepEqual(parseStorefrontHash("#market/shop/m%2F88?tab=clearance"), {
    view: "shop",
    merchantId: "m/88",
  });

  // parseStorefrontHash buyer center tabs
  assert.deepEqual(parseStorefrontHash("#market/buyer"), {
    view: "buyer-center",
    buyerTab: "orders",
  });
  assert.deepEqual(parseStorefrontHash("#market/buyer/inquiries?sub=apt"), {
    view: "buyer-center",
    buyerTab: "quotes",
  });
  assert.deepEqual(parseStorefrontHash("#market/buyer/quotes"), {
    view: "buyer-center",
    buyerTab: "quotes",
  });
  assert.deepEqual(parseStorefrontHash("#market/buyer/aftersales"), {
    view: "buyer-center",
    buyerTab: "aftersales",
  });
  assert.deepEqual(parseStorefrontHash("#market/buyer/not-a-tab"), {
    view: "buyer-center",
    buyerTab: "orders",
  });

  // pushStorefrontHash & replaceStorefrontHash deduplicate identical hashes
  pushStorefrontHash("#market/shop/m-1");
  pushStorefrontHash("#market/shop/m-1");
  assert.deepEqual(env.historyCalls.push, ["#market/shop/m-1"]);

  replaceStorefrontHash("#market/buyer/inquiries");
  replaceStorefrontHash("#market/buyer/inquiries");
  assert.deepEqual(env.historyCalls.replace, ["#market/buyer/inquiries"]);
});

test("AfterSalesOpenModal.tsx: lineBudgetRemainingQty handles missing budget, held/paid deductions, and clamping at 0", async () => {
  const { module: modalMod } = await runnerImport(
    srcPath("pages/storefront/AfterSalesOpenModal.tsx"),
    { configFile: false },
  );
  const { lineBudgetRemainingQty } = modalMod;

  assert.equal(lineBudgetRemainingQty({ lines: [] }, "l1", 10), 10);
  assert.equal(
    lineBudgetRemainingQty(
      { refundBudget: { heldQty: { l1: 3 }, paidQty: { l1: 2 } } },
      "l1",
      10,
    ),
    5,
  );
  assert.equal(
    lineBudgetRemainingQty(
      { refundBudget: { heldQty: { l1: 8 }, paidQty: { l1: 5 } } },
      "l1",
      10,
    ),
    0,
  );
  assert.equal(
    lineBudgetRemainingQty(
      { refundBudget: { heldQty: { other: 4 }, paidQty: {} } },
      "l1",
      7,
    ),
    7,
  );
  assert.equal(
    lineBudgetRemainingQty(
      { refundBudget: { heldQty: { l1: 0 }, paidQty: { l1: 0 } } },
      "l1",
      0,
    ),
    0,
  );
});

test("services/api.ts: resolveWechatAbnormalRefund protects session B pending key from late 200 and 409, and whitespace explicitKey never sends empty Idempotency-Key", async (t) => {
  installBrowserEnv(t);
  const { apiMod } = await createSharedApiModules(t);
  const { api } = apiMod;

  const fetchMock = t.mock.method(globalThis, "fetch");

  for (const staleOutcome of ["200", "409"]) {
    const deferredA = createDeferred();
    const captured = [];
    let callIdx = 0;

    fetchMock.mock.mockImplementation(async (url, init) => {
      assert.equal(String(url), "/api/wechat/refund-abnormal-resolve");
      const idemKey = new Headers(init?.headers).get("Idempotency-Key");
      callIdx += 1;
      if (callIdx === 1) {
        captured.push({ phase: "A", key: idemKey });
        return deferredA.promise;
      }
      if (callIdx === 2) {
        captured.push({ phase: "B1", key: idemKey });
        return Response.json(
          { code: "SERVICE_UNAVAILABLE", message: "retry" },
          { status: 503 },
        );
      }
      if (callIdx === 3) {
        captured.push({ phase: "B2", key: idemKey });
        return Response.json({ data: { id: "ref_ok" } });
      }
      throw new Error(`Unexpected callIdx=${callIdx}`);
    });

    const payload = {
      refundId: `ref_${staleOutcome}`,
      offlineReference: "BANK-REF-001",
      amountCents: 1200,
      refundedAt: "2026-12-01T08:00:00Z",
    };
    const reqA = api.resolveWechatAbnormalRefund(payload);

    api.clearSession();

    await assert.rejects(api.resolveWechatAbnormalRefund(payload), {
      status: 503,
    });

    if (staleOutcome === "200") {
      deferredA.resolve(Response.json({ data: { id: "stale" } }));
      await reqA;
    } else {
      deferredA.resolve(
        Response.json({ code: "CONFLICT", message: "stale" }, { status: 409 }),
      );
      await assert.rejects(reqA, { status: 409 });
    }

    await api.resolveWechatAbnormalRefund(payload);

    assert.equal(captured.length, 3);
    assert.ok(captured[0].key && captured[1].key);
    assert.notEqual(captured[0].key, captured[1].key);
    assert.equal(
      captured[2].key,
      captured[1].key,
      `resolveWechatAbnormalRefund late ${staleOutcome} must not wipe session B pending key`,
    );
  }

  // Whitespace explicitKey must not send an empty Idempotency-Key header
  const seenExplicitKeys = [];
  fetchMock.mock.mockImplementation(async (_url, init) => {
    seenExplicitKeys.push(new Headers(init?.headers).get("Idempotency-Key"));
    return Response.json({ data: { ok: true } });
  });
  await api.runCommand("order.cancel", { orderId: "ord_ws", reason: "test" }, "   ");
  assert.equal(seenExplicitKeys.length, 1);
  assert.ok(
    seenExplicitKeys[0] && seenExplicitKeys[0].trim().length > 0,
    "whitespace explicitKey must fall back to generated non-empty key",
  );
});

test("services/api.ts: cold-boot altTokenKey sync, throwing sessionStorage resilience, register/logout/health 401 epoch protection, and sync fetch throw cleanup", async (t) => {
  const env = installBrowserEnv(t);
  // Pre-seed ONLY legacy altTokenKey BEFORE importing services/api.ts
  env.storage.set("market.console.token", "legacy_boot_tok");

  const { apiMod } = await createSharedApiModules(t);
  const { api, getSessionEpoch } = apiMod;
  const fetchMock = t.mock.method(globalThis, "fetch");

  // 1. Cold boot reads altTokenKey and sends Authorization header
  assert.equal(api.hasSession(), true);
  let seenAuth = "";
  fetchMock.mock.mockImplementationOnce(async (_url, init) => {
    seenAuth = new Headers(init?.headers).get("Authorization") ?? "";
    return Response.json({ data: { id: "u_boot" } });
  });
  await api.me();
  assert.equal(seenAuth, "Bearer legacy_boot_tok");

  // 2. register() increments sessionEpoch, sets tokenKey, and clears stale altTokenKey
  const epochBeforeReg = getSessionEpoch();
  fetchMock.mock.mockImplementationOnce(async () =>
    Response.json({ data: { token: "tok_reg", user: { id: "u_reg" } } }),
  );
  await api.register("newUser", "pw");
  assert.equal(getSessionEpoch(), epochBeforeReg + 1);
  assert.equal(env.storage.get("yifulu.market.console.token"), "tok_reg");
  assert.equal(env.storage.has("market.console.token"), false);

  // 3. logout() calls /api/auth/logout, clears session, and increments epoch
  const epochBeforeLogout = getSessionEpoch();
  let logoutPath = "";
  fetchMock.mock.mockImplementationOnce(async (url) => {
    logoutPath = String(url);
    return Response.json({ data: { ok: true } });
  });
  await api.logout();
  assert.equal(logoutPath, "/api/auth/logout");
  assert.equal(api.hasSession(), false);
  assert.equal(getSessionEpoch(), epochBeforeLogout + 1);

  // 4. health() stale 401 from superseded session does NOT clear new session, while same-epoch 401 DOES
  env.dispatchedEvents.length = 0;
  fetchMock.mock.mockImplementationOnce(async () =>
    Response.json({ data: { token: "tok_h1", user: { id: "u_h1" } } }),
  );
  await api.login("h1", "pw");
  const staleHealth401 = createDeferred();
  fetchMock.mock.mockImplementation(async (url) => {
    if (String(url).includes("/api/auth/login")) {
      return Response.json({ data: { token: "tok_h2", user: { id: "u_h2" } } });
    }
    return staleHealth401.promise;
  });
  const staleHealthReq = api.health();
  await api.login("h2", "pw");
  const epochH2 = getSessionEpoch();
  staleHealth401.resolve(Response.json({ code: "UNAUTHORIZED" }, { status: 401 }));
  await assert.rejects(staleHealthReq, { status: 401 });
  assert.equal(api.hasSession(), true);
  assert.equal(getSessionEpoch(), epochH2);
  assert.deepEqual(env.dispatchedEvents, []);

  // Same-epoch health() 401 clears session and dispatches once
  fetchMock.mock.mockImplementationOnce(async () =>
    Response.json({ code: "UNAUTHORIZED" }, { status: 401 }),
  );
  await assert.rejects(api.health(), { status: 401 });
  assert.equal(api.hasSession(), false);
  assert.equal(getSessionEpoch(), epochH2 + 1);
  assert.deepEqual(env.dispatchedEvents, ["market-auth-expired"]);

  // 5. Synchronous throw inside fetchOrderMediaObjectUrl leaves orderMediaInflight clean
  let mediaAttempt = 0;
  fetchMock.mock.mockImplementation((url) => {
    assert.ok(String(url).includes("/api/order-media/ord_sync/ev_sync"));
    mediaAttempt += 1;
    if (mediaAttempt === 1) {
      throw new Error("sync fetch boom");
    }
    return Promise.resolve(new Response(new Blob(["recovered"], { type: "image/png" })));
  });
  const firstSyncResult = await api.fetchOrderMediaObjectUrl("ord_sync", "ev_sync");
  assert.equal(firstSyncResult, undefined);
  const secondSyncResult = await api.fetchOrderMediaObjectUrl("ord_sync", "ev_sync");
  assert.equal(secondSyncResult, "blob:test-1");
  assert.equal(mediaAttempt, 2);

  // 6. Throwing sessionStorage does not crash login or clearSession
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {
        throw new Error("SecurityError");
      },
    },
  });
  fetchMock.mock.mockImplementationOnce(async () =>
    Response.json({ data: { token: "tok_mem_only", user: { id: "u_mem" } } }),
  );
  await api.login("memUser", "pw");
  assert.equal(api.hasSession(), true);
  api.clearSession();
  assert.equal(api.hasSession(), false);
});

test("storefrontApi.ts: 401 stale suppression, same-epoch sync with api.clearSession, and undefined window safety", async (t) => {
  const env = installBrowserEnv(t);
  const { apiMod, storefrontMod } = await createSharedApiModules(t);
  const { api, getSessionEpoch } = apiMod;
  const { storefrontApi } = storefrontMod;

  const fetchMock = t.mock.method(globalThis, "fetch");

  // 1. Same-epoch 401 syncs api.clearSession() and emits market-auth-expired once
  fetchMock.mock.mockImplementationOnce(async () =>
    Response.json({ data: { token: "tok_sf_1", user: { id: "u_sf_1" } } }),
  );
  await api.login("buyer1", "pw");
  env.storage.set("market.console.token", "legacy_sf");
  const epochBefore = getSessionEpoch();
  fetchMock.mock.mockImplementationOnce(async () =>
    Response.json({ code: "UNAUTHORIZED" }, { status: 401 }),
  );
  await assert.rejects(storefrontApi.loadShop("m_1"), { status: 401 });
  assert.equal(api.hasSession(), false);
  assert.equal(getSessionEpoch(), epochBefore + 1);
  assert.equal(env.storage.has("yifulu.market.console.token"), false);
  assert.equal(env.storage.has("market.console.token"), false);
  assert.deepEqual(env.dispatchedEvents, ["market-auth-expired"]);

  // 2. Stale 401 from superseded session A does NOT clear newly logged-in session B
  env.dispatchedEvents.length = 0;
  fetchMock.mock.mockImplementationOnce(async () =>
    Response.json({ data: { token: "tok_sf_A", user: { id: "u_sf_A" } } }),
  );
  await api.login("buyerA", "pw");
  const stale401 = createDeferred();
  fetchMock.mock.mockImplementation(async (url) => {
    if (String(url).includes("/api/auth/login")) {
      return Response.json({ data: { token: "tok_sf_B", user: { id: "u_sf_B" } } });
    }
    return stale401.promise;
  });
  const staleShopReq = storefrontApi.loadShop("m_stale");
  await api.login("buyerB", "pw");
  const epochB = getSessionEpoch();
  stale401.resolve(Response.json({ code: "UNAUTHORIZED" }, { status: 401 }));
  await assert.rejects(staleShopReq, { status: 401 });
  assert.equal(api.hasSession(), true);
  assert.equal(getSessionEpoch(), epochB);
  assert.deepEqual(env.dispatchedEvents, []);

  // 3. Same-epoch 401 when window is undefined does not throw ReferenceError
  delete globalThis.window;
  fetchMock.mock.mockImplementationOnce(async () =>
    Response.json({ code: "UNAUTHORIZED" }, { status: 401 }),
  );
  await assert.rejects(storefrontApi.loadShop("m_no_win"), { status: 401 });
  assert.equal(api.hasSession(), false);
  assert.equal(getSessionEpoch(), epochB + 1);
});

test("FIFO cap enforcement across MAX_PENDING_COMMAND_KEYS (200), MAX_PENDING_STOREFRONT_COMMAND_KEYS (200), and MAX_UNAVAILABLE_EVIDENCE_IDS (500)", async (t) => {
  installBrowserEnv(t);
  const { apiMod, merchantMod, storefrontMod } = await createSharedApiModules(t);
  const { api } = apiMod;
  const { fetchAuthorizedEvidenceUrl } = merchantMod;
  const { storefrontApi } = storefrontMod;

  const fetchMock = t.mock.method(globalThis, "fetch");

  // 1. services/api.ts MAX_PENDING_COMMAND_KEYS = 200
  const apiKeysByOrder = new Map();
  fetchMock.mock.mockImplementation(async (_url, init) => {
    const body = JSON.parse(String(init?.body ?? "{}"));
    const key = new Headers(init?.headers).get("Idempotency-Key");
    const list = apiKeysByOrder.get(body.orderId) ?? [];
    list.push(key);
    apiKeysByOrder.set(body.orderId, list);
    return Response.json({ code: "TEMP", message: "retry" }, { status: 503 });
  });
  for (let i = 0; i < 201; i += 1) {
    await assert.rejects(
      api.runCommand("order.cancel", { orderId: `cap_api_${i}`, reason: "r" }),
      { status: 503 },
    );
  }
  // Check entry 1 first (retained -> identical key), then entry 0 (evicted -> new key)
  await assert.rejects(
    api.runCommand("order.cancel", { orderId: "cap_api_1", reason: "r" }),
    { status: 503 },
  );
  await assert.rejects(
    api.runCommand("order.cancel", { orderId: "cap_api_0", reason: "r" }),
    { status: 503 },
  );
  assert.equal(
    apiKeysByOrder.get("cap_api_1")[0],
    apiKeysByOrder.get("cap_api_1")[1],
    "entry 1 must remain in pendingCommandKeys at cap 200",
  );
  assert.notEqual(
    apiKeysByOrder.get("cap_api_0")[0],
    apiKeysByOrder.get("cap_api_0")[1],
    "entry 0 must be FIFO-evicted from pendingCommandKeys at cap 200",
  );

  // 2. storefrontApi.ts MAX_PENDING_STOREFRONT_COMMAND_KEYS = 200
  const sfKeysByOrder = new Map();
  fetchMock.mock.mockImplementation(async (_url, init) => {
    const body = JSON.parse(String(init?.body ?? "{}"));
    const key = new Headers(init?.headers).get("Idempotency-Key");
    const list = sfKeysByOrder.get(body.orderId) ?? [];
    list.push(key);
    sfKeysByOrder.set(body.orderId, list);
    return Response.json({ code: "TEMP", message: "retry" }, { status: 503 });
  });
  for (let i = 0; i < 201; i += 1) {
    await assert.rejects(
      storefrontApi.runCommand("order.cancel", {
        orderId: `cap_sf_${i}`,
        reason: "r",
      }),
      { status: 503 },
    );
  }
  await assert.rejects(
    storefrontApi.runCommand("order.cancel", { orderId: "cap_sf_1", reason: "r" }),
    { status: 503 },
  );
  await assert.rejects(
    storefrontApi.runCommand("order.cancel", { orderId: "cap_sf_0", reason: "r" }),
    { status: 503 },
  );
  assert.equal(
    sfKeysByOrder.get("cap_sf_1")[0],
    sfKeysByOrder.get("cap_sf_1")[1],
    "entry 1 must remain in pendingStorefrontCommandKeys at cap 200",
  );
  assert.notEqual(
    sfKeysByOrder.get("cap_sf_0")[0],
    sfKeysByOrder.get("cap_sf_0")[1],
    "entry 0 must be FIFO-evicted from pendingStorefrontCommandKeys at cap 200",
  );

  // 3. merchantApi.ts MAX_UNAVAILABLE_EVIDENCE_IDS = 500
  fetchMock.mock.mockImplementationOnce(async () =>
    Response.json({ data: { token: "tok_cap_m", user: { id: "u_cap_m" } } }),
  );
  await api.login("capMerchant", "pw");
  let phase = "fill";
  let retriedEv0 = 0;
  let retriedEv1 = 0;
  fetchMock.mock.mockImplementation(async (url) => {
    const href = String(url);
    if (phase === "fill") {
      return new Response("Forbidden", { status: 403 });
    }
    if (href.endsWith("/ev_cap_0")) {
      retriedEv0 += 1;
      return new Response(new Blob(["ev0"], { type: "image/png" }));
    }
    if (href.endsWith("/ev_cap_1")) {
      retriedEv1 += 1;
      return new Response(new Blob(["ev1"], { type: "image/png" }));
    }
    throw new Error(`Unexpected fetch: ${href}`);
  });
  for (let i = 0; i < 501; i += 1) {
    assert.equal(await fetchAuthorizedEvidenceUrl(`ev_cap_${i}`), null);
  }
  phase = "verify";
  // ev_cap_1 is still blocked -> returns null without fetching
  assert.equal(await fetchAuthorizedEvidenceUrl("ev_cap_1"), null);
  assert.equal(retriedEv1, 0);
  // ev_cap_0 was FIFO-evicted -> fetches and succeeds
  assert.equal(await fetchAuthorizedEvidenceUrl("ev_cap_0"), "blob:test-1");
  assert.equal(retriedEv0, 1);
});
