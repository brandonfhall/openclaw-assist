// Pairing codes and client tokens. A token is stored only as its SHA-256 hash.
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";

const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // no 0/O or 1/I
const CODE_LENGTH = 16;
const CODE_TTL_MS = 10 * 60_000;
const MAX_CODES = 5;
const FAILURE_WINDOW_MS = 60_000;
const MAX_FAILURES = 10;

const hash = (value) => createHash("sha256").update(value).digest("hex");

export class RequestError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export class Clients {
  // Codes stay in memory, so a Gateway restart cancels them.
  #codes = new Map();
  #failures = [];
  #running = new Map();

  constructor(store, now = Date.now) {
    this.store = store;
    this.now = now;
  }

  createCode(label = "Home Assistant") {
    if (typeof label !== "string" || !label.trim() || label.length > 80) {
      throw new RequestError(400, "invalid_label");
    }
    this.#dropExpiredCodes();
    if (this.#codes.size >= MAX_CODES) throw new RequestError(429, "too_many_codes");
    const code = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
    const expiresAt = this.now() + CODE_TTL_MS;
    this.#codes.set(hash(code), { label: label.trim(), expiresAt });
    return { code: code.match(/.{4}/g).join("-"), expiresAt: new Date(expiresAt).toISOString() };
  }

  async pair(input) {
    this.#failures = this.#failures.filter((time) => time > this.now() - FAILURE_WINDOW_MS);
    if (this.#failures.length >= MAX_FAILURES) throw new RequestError(429, "too_many_attempts");
    this.#dropExpiredCodes();
    const key = typeof input === "string" ? hash(input.toUpperCase().replace(/[\s-]/g, "")) : "";
    const pending = this.#codes.get(key);
    if (!pending) {
      this.#failures.push(this.now());
      throw new RequestError(403, "invalid_code");
    }
    this.#codes.delete(key);
    const token = randomBytes(32).toString("base64url");
    const client = { id: randomUUID(), label: pending.label, createdAt: new Date(this.now()).toISOString() };
    await this.store.register(hash(token), client);
    return { token, clientId: client.id };
  }

  async authenticate(header) {
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(header ?? "")?.[1];
    const client = token && (await this.store.lookup(hash(token)));
    if (!client) throw new RequestError(401, "unauthorized");
    return client;
  }

  async list() {
    return (await this.store.entries()).map(({ value }) => value);
  }

  async revoke(id) {
    const entry = (await this.store.entries()).find(({ value }) => value.id === id);
    if (!entry) return false;
    await this.store.delete(entry.key);
    for (const controller of this.#running.get(id) ?? []) controller.abort();
    return true;
  }

  // Tracks a running request so that revoking its client also stops it.
  track(id, controller) {
    const running = this.#running.get(id) ?? new Set();
    this.#running.set(id, running.add(controller));
    return () => {
      running.delete(controller);
      if (!running.size && this.#running.get(id) === running) this.#running.delete(id);
    };
  }

  #dropExpiredCodes() {
    for (const [key, { expiresAt }] of this.#codes) if (expiresAt <= this.now()) this.#codes.delete(key);
  }
}
