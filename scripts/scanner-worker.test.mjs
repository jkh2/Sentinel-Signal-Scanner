import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { scannerOffline } from "./scanner-offline.mjs";

const origin = "https://radio.example";
const entry = "/assets/index-a.js";
const current = "sentinel-scanner-shell-v2";
const previous = "sentinel-scanner-shell-v1";

function fixture() {
  const events = {};
  const stores = new Map([
    [previous, new Map()],
    ["other-app", new Map()],
  ]);
  const network = new Map([
    ["/", '<meta name="scanner-shell"><script src="' + entry + '"></script>'],
    [entry, "script"],
  ]);
  const caches = {
    keys: () => [...stores.keys()],
    delete: (key) => stores.delete(key),
    open(key) {
      if (!stores.has(key)) stores.set(key, new Map());
      const store = stores.get(key);
      return {
        put: (path, response) => store.set(path, response),
        keys: () => [...store.keys()].map((path) => ({ url: origin + path })),
        match: (path) => store.get(path)?.clone(),
      };
    },
  };
  runInNewContext(readFileSync(new URL("./scanner-worker.js", import.meta.url), "utf8"), {
    BUILD: { version: "v2", assets: [entry] },
    URL,
    self: {
      location: { origin },
      addEventListener: (type, handler) => (events[type] = handler),
      clients: { claim() {} },
    },
    caches,
    fetch(path, options) {
      assert.equal(options.credentials, "omit");
      assert.equal(options.redirect, "error");
      const body = network.get(path);
      if (!body) throw new Error("offline");
      const type = body.startsWith("<") ? "text/html" : "text/javascript";
      return new Response(body, { headers: { "Content-Type": type } });
    },
  });

  function send(type, extra = {}) {
    let result;
    const capture = (value) => (result = value);
    events[type]({ waitUntil: capture, respondWith: capture, ...extra });
    return result;
  }
  return {
    stores,
    network,
    send,
    request(path, method = "GET", mode = "navigate") {
      return send("fetch", { request: { url: new URL(path, origin).href, method, mode } });
    },
    async saved() {
      let reply;
      await send("message", {
        data: "scanner-shell-status",
        ports: [{ postMessage: (v) => (reply = v) }],
      });
      return reply;
    },
  };
}

test("cold launch serves the console and client scripts only", async () => {
  const { network, send, request, saved } = fixture();
  await send("install");
  network.clear();
  assert.equal(await saved(), true);
  assert.match(await (await request("/")).text(), /scanner-shell/);
  assert.equal(await (await request(entry)).text(), "script");
  for (const path of [
    "/api/chat",
    "/_serverFn/test",
    "/?install=1",
    entry + "?v=1",
    "/assets/other.js",
    "https://elsewhere.example" + entry,
  ]) {
    assert.equal(request(path), undefined);
  }
  assert.equal(request("/", "GET", "cors"), undefined);
  assert.equal(request(entry, "POST"), undefined);
});

test("an update waits for activation and leaves other applications alone", async () => {
  const { stores, send } = fixture();
  await send("install");
  assert.ok(stores.has(previous));
  await send("activate");
  assert.deepEqual([...stores.keys()], ["other-app", current]);
});

test("an incomplete deployment or sign-in page cannot replace a working copy", async () => {
  for (const [path, body] of [
    ["/", "<form>Login</form>"],
    ["/", '<meta name="scanner-shell">/assets/index-old.js'],
    [entry, "<html>fallback</html>"],
    [entry, null],
  ]) {
    const { network, stores, send } = fixture();
    network.set(path, body);
    await assert.rejects(send("install"));
    assert.deepEqual([...stores.keys()], [previous, "other-app"]);
  }
});

test("eviction changes the status until the missing file can be restored", async () => {
  const { stores, send, network, saved } = fixture();
  await send("install");
  stores.get(current).delete(entry);
  network.delete(entry);
  assert.equal(await saved(), false);
  assert.ok(stores.get(current).has("/"));
  network.set(entry, "script");
  assert.equal(await saved(), true);
  assert.ok(stores.get(current).has(entry));
});

test("only client assets enter the versioned build, including lazy chunks", () => {
  function emit(name, lazy) {
    let worker;
    const ctx = {
      environment: { name },
      emitFile: ({ source }) => {
        worker = source;
      },
    };
    scannerOffline().generateBundle.call(
      ctx,
      {},
      {
        "assets/index-a.js": {},
        [lazy]: {},
        "assets/index-a.js.map": {},
        "server.js": {},
      },
    );
    return worker;
  }
  assert.equal(emit("ssr", "assets/three.js"), undefined);
  const first = emit("client", "assets/three-a.js");
  const second = emit("client", "assets/three-b.js");
  assert.match(first, /three-a\.js/);
  assert.doesNotMatch(first, /index-a\.js\.map|server\.js/);
  const version = (script) => script.match(/"version":"(\w+)"/)[1];
  assert.notEqual(version(first), version(second));
});
