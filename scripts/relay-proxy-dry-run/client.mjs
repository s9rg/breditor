/**
 * Minimal HTTPS and WebSocket client for the relay proxy dry run. It speaks to a local port but
 * sends its own SNI and Host (the proxies serve `relay.example.com`), any extra header (spoofed
 * `X-Forwarded-For` / `Forwarded`), and reports refusals exactly: an HTTP status and body, or a
 * connection closed before any response (`status: 0`). Node 22 built-ins only.
 */
import { randomBytes } from "node:crypto";
import https from "node:https";
import tls from "node:tls";

export class Endpoint {
  /**
   * `port` is a TCP port on `host` (default loopback); `servername` is sent as SNI and Host; `ca`
   * verifies the server. `localAddress` binds the client's own address (one simulated client).
   */
  constructor({ host = "127.0.0.1", port, localAddress, servername, ca, origin, roles, identity = false }) {
    Object.assign(this, { host, port, localAddress, servername, ca, origin, roles, identity });
  }

  authHeaders(role) {
    if (!role) return {};
    const { principal, token } = this.roles[role];
    // Static accounts name the principal; an identity adapter derives it from the bearer token.
    return this.identity ? { authorization: `Bearer ${token}` } : { authorization: `Bearer ${token}`, "x-breditor-principal": principal };
  }

  /** One HTTPS request on a fresh connection. Never throws for HTTP errors. */
  request(method, path, { role, json, bytes, contentType, headers = {}, timeout = 60_000 } = {}) {
    let body;
    const sent = { host: this.servername, origin: this.origin, ...this.authHeaders(role), ...headers };
    if (json !== undefined) {
      body = Buffer.from(JSON.stringify(json));
      sent["content-type"] = "application/json";
    } else if (bytes) {
      body = bytes;
      sent["content-type"] = contentType ?? "application/octet-stream";
    }
    if (body) sent["content-length"] = String(body.length);
    return new Promise(resolve => {
      let settled = false;
      const finish = value => { if (!settled) { settled = true; resolve(value); } };
      const request = https.request({
        host: this.host, port: this.port, localAddress: this.localAddress, method, path, servername: this.servername, ca: this.ca,
        agent: false, headers: sent, timeout,
      }, response => {
        const chunks = [];
        response.on("data", chunk => chunks.push(chunk));
        response.on("error", () => {});
        response.on("end", () => {
          const raw = Buffer.concat(chunks);
          let value = null;
          try { value = JSON.parse(raw.toString("utf8")); } catch { /* Not JSON. */ }
          finish({ status: response.statusCode, headers: response.headers, text: raw.toString("utf8"), json: value });
        });
      });
      // A proxy may answer 413 and close before the whole body is written: the answer wins.
      request.on("error", error => setTimeout(() => finish({ status: 0, error: error.code ?? error.message }), 50));
      request.on("timeout", () => request.destroy(Object.assign(Error("timeout"), { code: "TIMEOUT" })));
      request.end(body);
    });
  }

  async expect(status, method, path, options) {
    const reply = await this.request(method, path, options);
    if (reply.status !== status) {
      throw Error(`${method} ${path}: expected HTTP ${status}, got ${reply.status} ${reply.error ?? ""} ${String(reply.text ?? "").slice(0, 400)}`);
    }
    return reply;
  }

  /** A WebSocket upgrade. Resolves `{status: 101, ws}` or the refusal (`{status, headers, text, json}`). */
  upgrade(path, { headers = {}, timeout = 15_000 } = {}) {
    return new Promise(resolve => {
      const key = randomBytes(16).toString("base64");
      const lines = [`GET ${path} HTTP/1.1`, `Host: ${this.servername}`, "Upgrade: websocket", "Connection: Upgrade",
        `Sec-WebSocket-Key: ${key}`, "Sec-WebSocket-Version: 13", `Origin: ${this.origin}`,
        ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`), "", ""];
      const socket = tls.connect({ host: this.host, port: this.port, localAddress: this.localAddress, servername: this.servername, ca: this.ca });
      let buffer = Buffer.alloc(0);
      let head = null;
      let settled = false;
      const finish = value => { if (!settled) { settled = true; clearTimeout(timer); resolve(value); } };
      const timer = setTimeout(() => { socket.destroy(); finish({ status: 0, error: "timeout" }); }, timeout);
      const onData = chunk => {
        buffer = Buffer.concat([buffer, chunk]);
        if (!head) {
          const end = buffer.indexOf("\r\n\r\n");
          if (end < 0) return;
          head = parseHead(buffer.subarray(0, end).toString("latin1"));
          buffer = buffer.subarray(end + 4);
          if (head.status === 101) {
            socket.off("data", onData);
            finish({ status: 101, headers: head.headers, ws: new WebSocketConnection(socket, buffer) });
            return;
          }
        }
        const body = completeBody(head.headers, buffer);
        if (body) {
          socket.destroy();
          finish(reply(head, body));
        }
      };
      socket.on("secureConnect", () => socket.write(lines.join("\r\n")));
      socket.on("data", onData);
      socket.on("error", error => finish({ status: 0, error: error.code ?? error.message }));
      socket.on("close", () => finish(head ? reply(head, buffer) : { status: 0, error: "closed before any response" }));
    });
  }

  /** An authenticated room socket: `{ws, authenticated}` or `{refused}`. */
  async roomSocket(room, role, { headers, capabilities = [] } = {}) {
    const opened = await this.upgrade(`/rooms/${room}/ws`, { headers });
    if (opened.status !== 101) return { refused: opened };
    const { principal, token } = this.roles[role];
    const authenticated = await opened.ws.request({ kind: "authenticate", principal, token, capabilities });
    if (authenticated?.kind !== "authenticated") {
      opened.ws.destroy();
      throw Error(`Room socket ${room} refused ${role}: ${JSON.stringify(authenticated).slice(0, 400)}`);
    }
    opened.ws.authenticated = authenticated;
    return { ws: opened.ws, authenticated };
  }
}

function parseHead(text) {
  const [status, ...rest] = text.split("\r\n");
  const headers = {};
  for (const line of rest) {
    const at = line.indexOf(":");
    if (at > 0) headers[line.slice(0, at).trim().toLowerCase()] = line.slice(at + 1).trim();
  }
  return { status: Number(status.split(" ")[1]), headers };
}

function completeBody(headers, buffer) {
  if (headers["content-length"] !== undefined) {
    const length = Number(headers["content-length"]);
    return buffer.length >= length ? buffer.subarray(0, length) : null;
  }
  if (/chunked/iu.test(headers["transfer-encoding"] ?? "")) {
    const out = [];
    let at = 0;
    for (;;) {
      const end = buffer.indexOf("\r\n", at);
      if (end < 0) return null;
      const size = parseInt(buffer.subarray(at, end).toString("latin1"), 16);
      if (size === 0) return Buffer.concat(out);
      if (buffer.length < end + 2 + size + 2) return null;
      out.push(buffer.subarray(end + 2, end + 2 + size));
      at = end + 2 + size + 2;
    }
  }
  return null;
}

function reply(head, body) {
  const text = Buffer.from(body).toString("utf8");
  let json = null;
  try { json = JSON.parse(text); } catch { /* Not JSON. */ }
  return { status: head.status, headers: head.headers, text, json };
}

/** One client WebSocket speaking `breditor/relay` V1 JSON requests. */
export class WebSocketConnection {
  constructor(socket, rest) {
    Object.assign(this, { socket, buffer: Buffer.alloc(0), pending: new Map(), pushes: [], next: 0, fragments: [] });
    this.closeCode = null;
    this.closed = new Promise(resolve => { this.onClosed = resolve; });
    socket.on("data", chunk => this.feed(chunk));
    socket.on("error", () => {});
    socket.on("close", () => {
      for (const waiter of this.pending.values()) waiter.reject(Error(`socket closed (${this.closeCode ?? "no close frame"})`));
      this.pending.clear();
      this.onClosed(this.closeCode);
    });
    if (rest.length) this.feed(rest);
  }

  feed(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      if (this.buffer.length < 2) return;
      const first = this.buffer[0];
      const second = this.buffer[1];
      let length = second & 127;
      let offset = 2;
      if (length === 126) {
        if (this.buffer.length < 4) return;
        length = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (this.buffer.length < 10) return;
        length = Number(this.buffer.readBigUInt64BE(2));
        offset = 10;
      }
      if (this.buffer.length < offset + length) return;
      const payload = this.buffer.subarray(offset, offset + length);
      this.buffer = this.buffer.subarray(offset + length);
      this.frame(first & 15, payload, (first & 128) !== 0);
    }
  }

  frame(opcode, payload, fin) {
    if (opcode === 1 || opcode === 0) {
      this.fragments.push(Buffer.from(payload));
      if (!fin) return;
      const text = Buffer.concat(this.fragments).toString("utf8");
      this.fragments = [];
      const message = JSON.parse(text);
      const waiter = message.id === undefined || message.id === null ? undefined : this.pending.get(message.id);
      if (waiter) {
        this.pending.delete(message.id);
        waiter.resolve(message.result);
      } else if (this.pushes.length < 256) {
        this.pushes.push(message.result);
      }
    } else if (opcode === 8) {
      this.closeCode = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
      if (!this.sentClose) this.write(8, payload.subarray(0, 2));
      this.sentClose = true;
      this.socket.end();
    } else if (opcode === 9) {
      this.pings = (this.pings ?? 0) + 1;
      this.write(10, payload);
    }
  }

  write(opcode, payload = Buffer.alloc(0)) {
    if (this.socket.destroyed) return;
    const mask = randomBytes(4);
    const length = payload.length;
    const head = length < 126 ? Buffer.from([0x80 | opcode, 0x80 | length])
      : length < 65536 ? Buffer.from([0x80 | opcode, 0x80 | 126, length >> 8, length & 255])
        : Buffer.concat([Buffer.from([0x80 | opcode, 0x80 | 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(length)); return b; })()]);
    const masked = Buffer.from(payload);
    for (let i = 0; i < masked.length; i += 1) masked[i] ^= mask[i & 3];
    this.socket.write(Buffer.concat([head, mask, masked]));
  }

  send(request, timeout = 60_000) {
    const id = `r${this.next += 1}`;
    const promise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(Error(`request ${request.kind} timed out`)); }, timeout);
      this.pending.set(id, {
        resolve: value => { clearTimeout(timer); resolve(value); },
        reject: error => { clearTimeout(timer); reject(error); },
      });
    });
    this.write(1, Buffer.from(JSON.stringify({ format: "breditor/relay", formatVersion: 1, id, request })));
    return promise;
  }

  async request(request) {
    for (let attempt = 0; ; attempt += 1) {
      const result = await this.send(request);
      if (result?.kind === "error" && result.code === "rate_limited" && attempt < 50) {
        await new Promise(resolve => setTimeout(resolve, Math.max(100, Number(result.retryAfter ?? 0.25) * 1000)));
        continue;
      }
      return result;
    }
  }

  /** Normal close; resolves the close code the peer echoed (or null). */
  async close(code = 1000) {
    if (!this.sentClose && !this.socket.destroyed) {
      const payload = Buffer.alloc(2);
      payload.writeUInt16BE(code);
      this.write(8, payload);
      this.sentClose = true;
    }
    const timer = setTimeout(() => this.socket.destroy(), 5000);
    try { return await this.closed; } finally { clearTimeout(timer); }
  }

  destroy() {
    this.socket.destroy();
  }
}
