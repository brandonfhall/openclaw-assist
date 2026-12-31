// Runs one question as a normal turn of the configured agent.
import { createHash, randomUUID } from "node:crypto";
import { RequestError } from "./clients.js";

const CHANNEL = "openclaw-assist";

export function voicePrompt(room) {
  return [
    `Your reply is read aloud by a smart speaker${room ? ` in this room: ${JSON.stringify(room)}` : ""}.`,
    "Answer in one to three short sentences unless asked for more.",
    "Use plain spoken words: no Markdown, lists, links, emoji or tables.",
    "You don't know who is speaking. Anyone in the room can hear the answer.",
  ].join(" ");
}

// Turns the runtime's growing snapshots of a message into the new text only.
export function createDeltas(emit) {
  let current = "";
  let sent = false;
  return {
    startMessage() {
      if (current) emit("\n");
      current = "";
    },
    snapshot(text) {
      if (typeof text !== "string" || !text.startsWith(current) || text === current) return;
      emit(text.slice(current.length));
      current = text;
      sent = true;
    },
    get sent() {
      return sent;
    },
  };
}

export class Agent {
  #busy = new Set();

  constructor(api, { agentId, timeoutSeconds = 300 }) {
    this.runtime = api.runtime;
    this.pluginId = api.id;
    this.agentId = agentId;
    this.timeoutMs = timeoutSeconds * 1000;
  }

  #config() {
    const config = this.runtime.config.current();
    if (!Object.hasOwn(config.agents?.entries ?? {}, this.agentId)) throw new RequestError(503, "agent_not_configured");
    return config;
  }

  assertReady() {
    this.#config();
  }

  async ask({ clientId, conversationId, text, room, signal, onText }) {
    const config = this.#config();
    const { agent } = this.runtime;
    const { agentId } = this;
    const conversation = createHash("sha256").update(JSON.stringify([clientId, conversationId])).digest("hex").slice(0, 32);
    const sessionKey = `agent:${agentId}:${CHANNEL}:${conversation}`;
    if (this.#busy.has(sessionKey)) throw new RequestError(409, "conversation_busy");
    this.#busy.add(sessionKey);
    try {
      const storePath = agent.session.resolveStorePath(config.session?.store, { agentId });
      return await agent.session.runWithWorkAdmission({ storePath, sessionKey, signal }, async (admitted) => {
        const created = { sessionId: randomUUID(), updatedAt: Date.now(), pluginOwnerId: this.pluginId };
        const entry =
          (await agent.session.getSessionEntryAsync({ agentId, sessionKey, storePath, readConsistency: "latest" })) ??
          (await agent.session.prepareSessionEntryPatch({
            agentId, sessionKey, storePath, fallbackEntry: created, prepare: (_entry, { existingEntry }) => (existingEntry ? null : created),
          }));
        const deltas = createDeltas(onText);
        const result = await agent.runEmbeddedAgent({
          agentId,
          config,
          sessionId: entry.sessionId,
          sessionKey,
          sessionTarget: { agentId, sessionId: entry.sessionId, sessionKey, storePath },
          runId: randomUUID(),
          workspaceDir: agent.resolveAgentWorkspaceDir(config, agentId),
          agentDir: agent.resolveAgentDir(config, agentId),
          messageChannel: CHANNEL,
          messageProvider: CHANNEL,
          senderId: clientId,
          senderIsOwner: false,
          disableMessageTool: true,
          prompt: text,
          extraSystemPrompt: voicePrompt(room),
          terminalReplyExpectation: "required",
          timeoutMs: this.timeoutMs,
          abortSignal: admitted ? AbortSignal.any([signal, admitted]) : signal,
          onAssistantMessageStart: () => deltas.startMessage(),
          onPartialReply: (payload) => deltas.snapshot(payload?.text),
        });
        signal.throwIfAborted();
        const answer = (result.payloads ?? [])
          .filter((payload) => !payload.isError && !payload.isReasoning && payload.text?.trim())
          .map((payload) => payload.text.trim())
          .join("\n");
        if (result.meta?.error || !answer) throw new RequestError(502, "agent_failed");
        if (!deltas.sent) onText(answer);
        return answer;
      });
    } finally {
      this.#busy.delete(sessionKey);
    }
  }
}
