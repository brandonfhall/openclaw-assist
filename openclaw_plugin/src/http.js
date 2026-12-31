// The HTTP API that the Home Assistant integration calls.
import { RequestError } from "./clients.js";

export const PREFIX = "/openclaw-assist/v1";
export const PROTOCOL = 1;
const MAX_BODY = 16 * 1024;
const MAX_TEXT = 4000;

const clean = (value, max) =>
  typeof value === "string" ? value.replace(/\p{Cc}+/gu, " ").trim().slice(0, max) : "";

async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY) throw new RequestError(413, "body_too_large");
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch {
    // Reported below.
  }
  throw new RequestError(400, "invalid_json");
}

function sendJson(response, status, value) {
  response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  response.end(JSON.stringify(value));
}

export function createHandler({ agent, clients, logger }) {
  const status = () => ({ protocol: PROTOCOL, agent: agent.agentId });

  async function ask(request, response, client) {
    const body = await readJson(request);
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text || text.length > MAX_TEXT) throw new RequestError(400, "invalid_text");
    const conversationId = clean(body.conversation_id, 128);
    if (!conversationId) throw new RequestError(400, "invalid_conversation_id");

    const controller = new AbortController();
    const untrack = clients.track(client.id, controller);
    const onClose = () => controller.abort();
    response.on("close", onClose);
    // Headers go out with the first event, so an early failure still gets a real status.
    const send = (event) => {
      if (response.destroyed || response.writableEnded) return;
      if (!response.headersSent) {
        response.writeHead(200, {
          "Content-Type": "application/x-ndjson",
          "Cache-Control": "no-store",
          "X-Accel-Buffering": "no",
        });
      }
      response.write(`${JSON.stringify(event)}\n`);
    };
    try {
      const answer = await agent.ask({
        clientId: client.id,
        conversationId,
        text,
        room: clean(body.room, 64),
        signal: controller.signal,
        onText: (delta) => send({ type: "text", text: delta }),
      });
      send({ type: "done", text: answer });
      response.end();
    } catch (error) {
      if (!response.headersSent) throw error;
      logger.warn(`answer failed: ${error.code ?? error.name}`);
      send({ type: "error", error: error instanceof RequestError ? error.code : "agent_failed" });
      response.end();
    } finally {
      response.off("close", onClose);
      untrack();
    }
  }

  return async function handle(request, response) {
    try {
      const path = new URL(request.url, "http://localhost").pathname.slice(PREFIX.length);
      const route = `${request.method} ${path}`;
      if (route === "POST /pair") {
        const { code } = await readJson(request);
        agent.assertReady();
        const { token, clientId } = await clients.pair(code);
        sendJson(response, 200, { ...status(), token, client_id: clientId });
        return true;
      }
      const client = await clients.authenticate(request.headers.authorization);
      if (route === "GET /status") {
        agent.assertReady();
        sendJson(response, 200, status());
      } else if (route === "POST /ask") {
        await ask(request, response, client);
      } else if (route === "DELETE /pair") {
        sendJson(response, 200, { revoked: await clients.revoke(client.id) });
      } else {
        throw new RequestError(404, "not_found");
      }
    } catch (error) {
      const known = error instanceof RequestError;
      if (!known) logger.error(`request failed: ${error.message}`);
      if (response.headersSent || response.destroyed) response.destroy();
      else sendJson(response, known ? error.status : 500, { error: known ? error.code : "internal_error" });
    }
    return true;
  };
}
