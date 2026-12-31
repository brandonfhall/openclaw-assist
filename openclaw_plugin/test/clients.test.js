import assert from "node:assert/strict";
import { test } from "node:test";
import { Clients } from "../src/clients.js";
import { memoryStore } from "./memory-store.js";

test("a code pairs once and gives a working token", async () => {
  const store = memoryStore();
  const clients = new Clients(store);
  const { code } = clients.createCode("Kitchen");
  const { token, clientId } = await clients.pair(code.toLowerCase());
  assert.equal((await clients.authenticate(`Bearer ${token}`)).id, clientId);
  await assert.rejects(clients.pair(code), { code: "invalid_code" });
  assert.ok(!JSON.stringify([...store.rows]).includes(token), "the token itself is never stored");
});

test("a code expires", async () => {
  let now = 0;
  const clients = new Clients(memoryStore(), () => now);
  const { code } = clients.createCode();
  now = 10 * 60_000;
  await assert.rejects(clients.pair(code), { code: "invalid_code" });
});

test("guessing codes is rate limited, then allowed again", async () => {
  let now = 0;
  const clients = new Clients(memoryStore(), () => now);
  for (let i = 0; i < 10; i++) await assert.rejects(clients.pair("nope"), { code: "invalid_code" });
  const { code } = clients.createCode();
  await assert.rejects(clients.pair(code), { code: "too_many_attempts" });
  now = 60_001;
  assert.ok((await clients.pair(code)).token);
});

test("missing, malformed and unknown tokens are refused", async () => {
  const clients = new Clients(memoryStore());
  for (const header of [undefined, "", "Bearer x", `Bearer ${"a".repeat(43)}`]) {
    await assert.rejects(clients.authenticate(header), { status: 401 });
  }
});

test("revoking stops the token and its running requests, and no other client's", async () => {
  const clients = new Clients(memoryStore());
  const a = await clients.pair(clients.createCode("a").code);
  const b = await clients.pair(clients.createCode("b").code);
  const running = { a: new AbortController(), b: new AbortController() };
  clients.track(a.clientId, running.a);
  clients.track(b.clientId, running.b);
  assert.equal(await clients.revoke(a.clientId), true);
  assert.equal(await clients.revoke(a.clientId), false);
  await assert.rejects(clients.authenticate(`Bearer ${a.token}`), { status: 401 });
  assert.equal(running.a.signal.aborted, true);
  assert.equal(running.b.signal.aborted, false);
  assert.deepEqual((await clients.list()).map(({ label }) => label), ["b"]);
});
