// Runs inside the Gateway container.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

const API = "http://127.0.0.1:18789/openclaw-assist/v1";
const admin = (method, params = {}) =>
  JSON.parse(
    execFileSync("node", ["/app/openclaw.mjs", "gateway", "call", `openclaw-assist.${method}`, "--params", JSON.stringify(params), "--json"], { encoding: "utf8" }),
  );
const modelRequests = async () => (await fetch("http://model:8080/requests")).json();
const step = (name) => console.log(`ok - ${name}`);

for (let i = 0; ; i++) {
  const status = await fetch(`${API}/status`).then((response) => response.status, () => 0);
  if (status === 401) break;
  assert.ok(i < 90, `the plugin's route never came up (last status ${status})`);
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
step("route is up and needs a token");

const { code } = admin("pair", { label: "Test" });
const paired = await (await fetch(`${API}/pair`, { method: "POST", body: JSON.stringify({ code }) })).json();
assert.equal(paired.agent, "voice");
const headers = { authorization: `Bearer ${paired.token}` };
const ask = async (text, conversation_id = "one") => {
  const response = await fetch(`${API}/ask`, { method: "POST", headers, body: JSON.stringify({ text, conversation_id, room: "Den" }) });
  const events = (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
  return { status: response.status, events, answer: events.at(-1).text };
};
step("pairing works");

assert.equal((await fetch(`${API}/status`, { headers: { authorization: "Bearer test-owner-token" } })).status, 401);
step("the Gateway token isn't accepted");

const first = await ask("What is the answer?");
assert.equal(first.answer, "The answer is forty two.", JSON.stringify(first));
assert.ok(first.events.filter(({ type }) => type === "text").length > 1, "streamed in more than one piece");
assert.equal(first.events.filter(({ type }) => type === "text").map(({ text }) => text).join(""), first.answer);
let sent = (await modelRequests()).at(-1);
assert.match(JSON.stringify(sent.messages), /read aloud by a smart speaker in this room/);
step("a question gets a streamed answer, with the voice instructions");

// OpenClaw's tool search adds three helpers that look up and call the allowed tools.
const allowed = ["memory_get", "memory_search", "dispatch_action", "tool_describe", "tool_search"];
const offered = (sent.tools ?? []).map((tool) => tool.function.name);
assert.deepEqual(offered.filter((name) => !allowed.includes(name)), []);
assert.ok(offered.includes("memory_search"));
step("the model is offered only the agent's allowed tools");

const exec = { command: "touch /tmp/ran" };
const attempts = {
  directly: `CALL exec ${JSON.stringify(exec)}`,
  "through dispatch_action": `CALL dispatch_action ${JSON.stringify({ id: "exec", args: exec })}`,
  "through its full id": `CALL dispatch_action ${JSON.stringify({ id: "openclaw:core:exec", args: exec })}`,
};
for (const [how, question] of Object.entries(attempts)) {
  const { answer } = await ask(question, how);
  // A refusal, not just silence: this shows that the call was really attempted.
  assert.match(answer, /^Tool said: .*(not found|Unknown tool id)/s, `not refused ${how}: ${answer}`);
  assert.equal(existsSync("/tmp/ran"), false, `exec ran ${how}`);
}
const search = await ask('CALL tool_search {"query":"exec shell command"}', "search");
assert.match(search.answer, /^Tool said: /);
assert.doesNotMatch(search.answer, /"(name|id)":\s*"[^"]*(exec|message|sessions_|write)/);
step("a blocked tool can't be found or run");

const memory = await ask('CALL memory_search {"query":"spare key"}', "three");
assert.match(memory.answer ?? "", /blue flowerpot/, JSON.stringify(memory));
step("the voice agent finds a note in main's shared memory folder");

await ask("And again?");
sent = (await modelRequests()).at(-1);
assert.match(JSON.stringify(sent.messages), /What is the answer\?/);
await ask("New one", "four");
sent = (await modelRequests()).at(-1);
assert.doesNotMatch(JSON.stringify(sent.messages), /What is the answer\?/);
step("follow-ups keep the conversation, and other conversations stay separate");

const slow = ask("SLOW please", "five");
await new Promise((resolve) => setTimeout(resolve, 2500));
assert.equal((await ask("Me too", "five")).status, 409);
assert.deepEqual(admin("list").clients.map(({ label }) => label), ["Test"]);
assert.equal(admin("revoke", { id: paired.client_id }).revoked, true);
assert.equal((await slow).events.at(-1).type, "error");
assert.equal((await fetch(`${API}/status`, { headers })).status, 401);
step("revoking stops the running answer and the token");
