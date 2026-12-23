/** A rehearsal writer: one room socket plus the native replica that keeps its offline work. */
import { RoomSocket } from "./clients.mjs";

export class Writer {
  constructor({ name, rest, native, room, role, configuration }) {
    Object.assign(this, { name, rest, native, room, role, configuration });
    this.acknowledged = "0";
    this.submitted = [];
    this.socket = null;
  }
  async connect(capabilities = []) {
    this.socket = await RoomSocket.open(this.rest, this.room, this.role, capabilities);
    return this.socket.authenticated;
  }
  async disconnect() {
    await this.socket?.close();
    this.socket = null;
  }
  async register() {
    const reply = await this.socket.request({ kind: "register" });
    const registration = reply?.registration;
    if (!registration?.lease?.writer || !registration.credential) throw Error(`${this.name} registration failed: ${JSON.stringify(reply)}`);
    this.writer = registration.lease.writer;
    this.credential = registration.credential;
    this.state = await this.native.request({
      op: "join", client: this.name, configuration: this.configuration, room: this.room,
      writer: this.writer, frame: this.socket.authenticated.frame,
    });
    return this.writer;
  }
  async resume() {
    return this.socket.request({ kind: "resume", writer: this.writer, credential: this.credential });
  }
  async clock(writer = this.writer) {
    const reply = await this.socket.request({ kind: "clock", writer });
    if (reply?.kind !== "clock") throw Error(`${this.name} clock failed: ${JSON.stringify(reply)}`);
    return reply.clock;
  }
  async sync() {
    const reply = await this.socket.request({ kind: "sync" });
    if (reply?.kind !== "catchup") throw Error(`${this.name} sync failed: ${JSON.stringify(reply)}`);
    this.state = await this.native.request({ op: "receive", client: this.name, frame: reply.frame });
    return this.state;
  }
  /** A local edit; `state` (the full document) is refreshed only by `sync`. */
  async edit(commands) {
    return this.native.request({ op: "apply", client: this.name, commands });
  }
  async history(op) {
    return this.native.request({ op, client: this.name });
  }
  async pending() {
    return this.native.request({ op: "groups", client: this.name, after: this.acknowledged });
  }
  /**
   * Deliver every local group after the acknowledged boundary. Groups in one batch are pipelined;
   * any that are not durably admitted in order are retried one at a time, which an exact retry
   * answers as a duplicate of the original receipt.
   */
  async deliver({ pipeline = false } = {}) {
    const delivered = [];
    for (;;) {
      const batch = await this.pending();
      if (!batch.groups.length) break;
      let replies;
      if (pipeline) {
        replies = await Promise.all(batch.groups.map(group => this.socket.send({ kind: "submit", group })));
      } else {
        replies = [];
        for (const group of batch.groups) replies.push(await this.socket.request({ kind: "submit", group }));
      }
      for (let index = 0; index < batch.groups.length; index += 1) {
        let reply = replies[index];
        if (reply?.kind !== "durable") reply = await this.socket.request({ kind: "submit", group: batch.groups[index] });
        if (reply?.kind !== "durable") throw Error(`${this.name} submit ${this.submitted.length + 1} was not durable: ${JSON.stringify(reply)}`);
        const entry = { group: batch.groups[index], sequence: reply.sequence, receipt: reply.receipt, duplicate: reply.duplicate };
        this.submitted.push(entry);
        delivered.push(entry);
      }
      this.acknowledged = batch.through;
      if (!batch.hasMore) break;
    }
    return delivered;
  }
}
