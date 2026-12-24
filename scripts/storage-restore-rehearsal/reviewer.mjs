/**
 * A rehearsal comment author: one `reviewV1` room socket plus a native replica and review session
 * that keep the author's own review events, so they survive the relay's loss like a browser tab's.
 */
import { RoomSocket } from "./clients.mjs";
import { withAnchorText } from "./lib.mjs";

export class Reviewer {
  /**
   * `writer` only names the native document replica the review session rides on; this author
   * never submits document groups, so it is never registered as a document writer.
   */
  constructor({ name, rest, native, room, role, configuration, writer }) {
    Object.assign(this, { name, rest, native, room, role, configuration, writer });
    this.acknowledged = "0";
    this.authored = "0";
    this.socket = null;
    this.joined = false;
    this.submitted = [];
  }
  async connect() {
    this.socket = await RoomSocket.open(this.rest, this.room, this.role, ["reviewV1"]);
    if (!this.joined) {
      await this.native.request({
        op: "join", client: this.name, configuration: this.configuration, room: this.room,
        writer: this.writer, frame: this.socket.authenticated.frame,
      });
      this.joined = true;
    }
    return this.socket.authenticated;
  }
  async disconnect() {
    await this.socket?.close();
    this.socket = null;
  }
  /** Register a review actor (`access`: the role the owner granted, `comment` or `moderator`). */
  async register(actor, access) {
    const reply = await this.socket.request({ kind: "reviewRegister", actor });
    const registration = reply?.registration;
    if (reply?.kind !== "reviewRegistered" || !registration?.credential) throw Error(`${this.name} review registration failed: ${JSON.stringify(reply)}`);
    this.actor = actor;
    this.credential = registration.credential;
    await this.native.request({
      op: "reviewSession", session: this.name, client: this.name, actor,
      principal: this.rest.roles[this.role].principal, access,
    });
  }
  async resume() {
    return this.socket.request({ kind: "reviewResume", actor: this.actor, credential: this.credential });
  }
  async clock() {
    const reply = await this.socket.request({ kind: "reviewClock", actor: this.actor });
    if (reply?.kind !== "reviewClock") throw Error(`${this.name} review clock failed: ${JSON.stringify(reply)}`);
    return reply.clock;
  }
  /** Import every accepted batch through the relay-verified sources the catchup carries. */
  async sync() {
    let cursor = null;
    for (;;) {
      const reply = await this.socket.request({ kind: "reviewSync", cursor });
      if (reply?.kind !== "reviewCatchup") throw Error(`${this.name} review sync failed: ${JSON.stringify(reply)}`);
      await this.native.request({ op: "reviewReceive", session: this.name, batches: reply.page.batches });
      cursor = reply.page.cursor;
      if (!reply.page.more) return cursor;
    }
  }
  /** Author one action locally; returns its event identity (a thread's identity when it creates one). */
  async act(action) {
    const { event, counter } = await this.native.request({ op: "reviewAct", session: this.name, action });
    this.authored = counter;
    return event;
  }
  /** Bring the native document replica to the relay's current state, as an open editor tab would. */
  async syncDocument() {
    const reply = await this.socket.request({ kind: "sync" });
    if (reply?.kind !== "catchup") throw Error(`${this.name} document sync failed: ${JSON.stringify(reply)}`);
    return this.native.request({ op: "receive", client: this.name, frame: reply.frame });
  }
  /** Resolve opaque anchors against this author's current document and read their original quotes. */
  async anchors(anchors) {
    const state = await this.native.request({ op: "state", client: this.name });
    const read = await this.native.request({ op: "anchorRead", client: this.name, anchors });
    return withAnchorText(state.document, read);
  }
  async view() {
    return this.native.request({ op: "reviewView", session: this.name });
  }
  /** Submit every locally authored event after the acknowledged counter as one frame. */
  async deliver() {
    if (this.authored === this.acknowledged) return null;
    const frame = await this.native.request({ op: "reviewFrame", session: this.name, after: this.acknowledged });
    const reply = await this.socket.request({ kind: "reviewSubmit", frame });
    const admission = reply?.admission;
    if (reply?.kind !== "reviewAdmission" || admission?.kind !== "durable") throw Error(`${this.name} review submit was not durable: ${JSON.stringify(reply)}`);
    const entry = { frame, sequence: admission.sequence, duplicate: admission.duplicate };
    this.submitted.push(entry);
    this.acknowledged = this.authored;
    return entry;
  }
}
