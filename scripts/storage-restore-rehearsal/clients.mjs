/** Network and native clients for the storage restore rehearsal. Node 22 globals only. */
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";

/** The native replica process (`experiments/relay/examples/rehearsal_native_client.rs`). */
export class NativeClients {
  constructor(executable) {
    this.child = spawn(executable, [], { stdio: ["pipe", "pipe", "pipe"] });
    this.lines = createInterface({ input: this.child.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();
    this.stderr = "";
    this.child.stderr.on("data", bytes => { this.stderr = (this.stderr + bytes.toString()).slice(-4096); });
    this.queue = Promise.resolve();
  }
  request(value) {
    const next = this.queue.then(async () => {
      this.child.stdin.write(JSON.stringify(value) + "\n");
      const line = await this.lines.next();
      if (line.done) throw Error(`Native client exited: ${this.stderr}`);
      const reply = JSON.parse(line.value);
      if (!reply.ok) throw Error(`Native ${value.op} failed: ${reply.error}`);
      return reply.result;
    });
    this.queue = next.catch(() => {});
    return next;
  }
  async close() {
    this.child.stdin.end();
    if (this.child.exitCode === null) await new Promise(resolve => this.child.once("close", resolve));
  }
}

/** REST calls as one of the rehearsal roles. */
export class Rest {
  constructor({ endpoint, origin, roles, accounts }) {
    Object.assign(this, { endpoint, origin, roles, accounts });
  }
  headers(role, extra = {}) {
    const headers = { origin: this.origin, ...extra };
    if (role) {
      const { principal, token } = this.roles[role];
      headers.authorization = `Bearer ${token}`;
      if (this.accounts) headers["x-breditor-principal"] = principal;
    }
    return headers;
  }
  async call(role, method, path, { json, bytes, contentType } = {}) {
    const headers = this.headers(role);
    let body;
    if (json !== undefined) {
      body = JSON.stringify(json);
      headers["content-type"] = "application/json";
    } else if (bytes) {
      body = bytes;
      headers["content-type"] = contentType;
    }
    for (let attempt = 0; ; attempt += 1) {
      const response = await fetch(this.endpoint + path, { method, headers, body, signal: AbortSignal.timeout(60_000) });
      const raw = Buffer.from(await response.arrayBuffer());
      const retry = Number(response.headers.get("retry-after"));
      if ((response.status === 429 || (response.status === 503 && raw.includes("busy"))) && attempt < 20) {
        await delay(Number.isFinite(retry) && retry > 0 ? retry * 1000 : 250);
        continue;
      }
      let value = null;
      try { value = JSON.parse(raw.toString("utf8")); } catch { /* Not JSON: assets and health. */ }
      return { status: response.status, raw, text: raw.toString("utf8"), json: value };
    }
  }
  async expect(role, method, path, status, options) {
    const reply = await this.call(role, method, path, options);
    if (reply.status !== status) {
      throw Error(`${method} ${path} as ${role}: expected HTTP ${status}, got ${reply.status} ${reply.text.slice(0, 512)}`);
    }
    return reply;
  }
  /** Resolves true when `/health` answers, false when the connection is refused or times out. */
  async healthy() {
    try {
      const response = await fetch(this.endpoint + "/health", { signal: AbortSignal.timeout(2_000) });
      return response.ok && (await response.text()).startsWith("breditor-relay");
    } catch {
      return false;
    }
  }
}

/** One authenticated room socket speaking `breditor/relay` V1. */
export class RoomSocket {
  static async open(rest, room, role, capabilities = []) {
    const socket = new RoomSocket();
    const url = rest.endpoint.replace(/^http/, "ws") + `/rooms/${room}/ws`;
    socket.ws = new WebSocket(url, { headers: { origin: rest.origin } });
    socket.pending = new Map();
    socket.next = 0;
    socket.pushes = [];
    socket.closed = new Promise(resolve => socket.ws.addEventListener("close", resolve, { once: true }));
    socket.ws.addEventListener("message", event => {
      const frame = JSON.parse(event.data);
      const waiter = frame.id === undefined || frame.id === null ? undefined : socket.pending.get(frame.id);
      if (waiter) {
        socket.pending.delete(frame.id);
        waiter.resolve(frame.result);
      } else if (socket.pushes.length < 64) {
        socket.pushes.push(frame.result);
      }
    });
    socket.ws.addEventListener("close", () => {
      for (const waiter of socket.pending.values()) waiter.reject(Error(`Room socket ${room} closed`));
      socket.pending.clear();
    });
    await new Promise((resolve, reject) => {
      socket.ws.addEventListener("open", resolve, { once: true });
      socket.ws.addEventListener("error", event => reject(Error(`Room socket ${room} failed`, { cause: event.error })), { once: true });
    });
    const { principal, token } = rest.roles[role];
    socket.authenticated = await socket.request({ kind: "authenticate", principal, token, capabilities });
    if (socket.authenticated.kind !== "authenticated") {
      throw Error(`Room socket ${room} refused ${role}: ${JSON.stringify(socket.authenticated)}`);
    }
    return socket;
  }
  send(request) {
    const id = `r${this.next += 1}`;
    const reply = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(Error(`Room socket request ${request.kind} timed out`));
      }, 60_000);
      this.pending.set(id, {
        resolve: value => { clearTimeout(timer); resolve(value); },
        reject: error => { clearTimeout(timer); reject(error); },
      });
    });
    this.ws.send(JSON.stringify({ format: "breditor/relay", formatVersion: 1, id, request }));
    return reply;
  }
  /** One request; tenant rate limits are waited out and retried. */
  async request(request) {
    for (let attempt = 0; ; attempt += 1) {
      const reply = await this.send(request);
      if (reply?.kind === "error" && reply.code === "rate_limited" && attempt < 50) {
        await delay(Math.max(100, Number(reply.retryAfter ?? 0.25) * 1000));
        continue;
      }
      return reply;
    }
  }
  async close() {
    if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) this.ws.close();
    await this.closed;
  }
}
