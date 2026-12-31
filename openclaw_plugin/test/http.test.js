import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { Clients, RequestError } from "../src/clients.js";
import { createHandler, PREFIX } from "../src/http.js";
import { memoryStore } from "./memory-store.js";

const logger = { warn() {}, error() {} };

async function serve(t, ask) {
  const clients = new Clients(memoryStore());
  const agent = { agentId: "voice", assertReady() {}, ask };
  const server = createServer(createHandler({ agent, clients, logger }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => (server.closeAllConnections(), server.close()));
  const base = `http://127.0.0.1:${server.address().port}${PREFIX}`;
  const { token, clientId } = await clients.pair(clients.createCode().code);
  const call = (path, options = {}) =>
    fetch(base + path, { ...options, headers: { authorization: `Bearer ${token}`, ...options.headers } });
  const post = (body, options) => call("/ask", { method: "POST", body: JSON.stringify(body), ...options });
  return { base, call, post, clients, clientId };
}
const question = { conversation_id: "c1", text: "Hi", room: "Den" };

test("streams the answer", async (t) => {
  let seen;
  const { post, clientId } = await serve(t, async (input) => {
    seen = input;
    input.onText("Hel");
    input.onText("lo");
    return "Hello";
  });
  const lines = (await (await post(question)).text()).trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(lines, [{ type: "text", text: "Hel" }, { type: "text", text: "lo" }, { type: "done", text: "Hello" }]);
  assert.deepEqual([seen.clientId, seen.conversationId, seen.text, seen.room], [clientId, "c1", "Hi", "Den"]);
});

test("a request can't choose the agent", async (t) => {
  let seen;
  const { post } = await serve(t, async (input) => ((seen = input), "ok"));
  await (await post({ ...question, agent: "main", agentId: "main" })).text();
  assert.deepEqual(Object.keys(seen).sort(), ["clientId", "conversationId", "onText", "room", "signal", "text"]);
});

test("refuses calls without a token, bad input and unknown paths", async (t) => {
  const { base, call, post } = await serve(t, async () => assert.fail("must not run"));
  assert.equal((await fetch(`${base}/ask`, { method: "POST", body: "{}" })).status, 401);
  assert.equal((await fetch(`${base}/status`)).status, 401);
  for (const body of [{}, { ...question, text: " " }, { ...question, text: "x".repeat(4001) }, { text: "Hi" }, []]) {
    assert.equal((await post(body)).status, 400);
  }
  assert.equal((await post({ ...question, text: "x".repeat(20_000) })).status, 413);
  assert.equal((await call("/nope")).status, 404);
});

test("an early failure keeps its status, a late one ends the stream", async (t) => {
  let late = false;
  const { post } = await serve(t, async ({ onText }) => {
    if (late) onText("Well");
    throw new RequestError(409, "conversation_busy");
  });
  assert.equal((await post(question)).status, 409);
  late = true;
  assert.match(await (await post(question)).text(), /"error":"conversation_busy"\}\n$/);
});

test("internal errors don't reach the caller", async (t) => {
  const { post } = await serve(t, async () => {
    throw new Error("secret detail");
  });
  const response = await post(question);
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: "internal_error" });
});

for (const how of ["disconnecting", "revoking"]) {
  test(`${how} stops the turn`, { timeout: 5000 }, async (t) => {
    const stopped = Promise.withResolvers();
    const { post, clients, clientId } = await serve(t, ({ signal, onText }) => {
      onText("Hm");
      return new Promise((_, reject) => signal.addEventListener("abort", () => (stopped.resolve(), reject(signal.reason))));
    });
    const controller = new AbortController();
    const response = await post(question, { signal: controller.signal });
    if (how === "revoking") {
      await clients.revoke(clientId);
      assert.match(await response.text(), /"type":"error"/);
    } else controller.abort();
    await stopped.promise;
  });
}

test("a client can remove its own pairing", async (t) => {
  const { call } = await serve(t, async () => "ok");
  assert.deepEqual(await (await call("/pair", { method: "DELETE" })).json(), { revoked: true });
  assert.equal((await call("/status")).status, 401);
});
