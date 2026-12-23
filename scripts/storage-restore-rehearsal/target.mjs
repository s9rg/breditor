/** Relay process control and the cold backup/restore mechanism for local and remote targets. */
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, chownSync, copyFileSync, lstatSync, mkdirSync, readdirSync, readlinkSync, rmSync, statfsSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { syncPath } from "./lib.mjs";

async function until(check, milliseconds, what) {
  const deadline = Date.now() + milliseconds;
  while (Date.now() < deadline) {
    if (await check()) return;
    await delay(100);
  }
  throw Error(`Timed out waiting until ${what}`);
}

/**
 * Copy a directory tree, preserving permission bits (and owners when running as root), and sync
 * every file and directory before returning. The destination must not exist yet or be empty.
 */
export function copyTree(source, destination) {
  mkdirSync(destination, { recursive: true });
  const root = process.getuid?.() === 0;
  const visit = (from, to) => {
    for (const name of readdirSync(from)) {
      const left = join(from, name);
      const right = join(to, name);
      const stat = lstatSync(left);
      if (stat.isDirectory()) {
        mkdirSync(right, { mode: stat.mode & 0o7777 });
        visit(left, right);
      } else if (stat.isFile()) {
        copyFileSync(left, right);
        syncPath(right);
      } else if (stat.isSymbolicLink()) {
        symlinkSync(readlinkSync(left), right);
      } else {
        throw Error(`Unsupported file type: ${left}`);
      }
      if (!stat.isSymbolicLink()) {
        chmodSync(right, stat.mode & 0o7777);
        if (root) chownSync(right, stat.uid, stat.gid);
      }
    }
    syncPath(to);
  };
  visit(source, destination);
}

/** Remove every entry inside a directory (it may be a mount point) and sync it. */
export function wipeDirectory(directory) {
  for (const name of readdirSync(directory)) rmSync(join(directory, name), { recursive: true, force: true });
  syncPath(directory);
  if (readdirSync(directory).length) throw Error(`${directory} is not empty after the wipe`);
}

export function filesystem(path) {
  const stat = statfsSync(path);
  const device = lstatSync(path).dev;
  return { path, device, type: stat.type, blockSize: stat.bsize, freeBytes: stat.bavail * stat.bsize, totalBytes: stat.blocks * stat.bsize };
}

/** A relay the driver starts itself on loopback (`serve-documents`). */
export class LocalTarget {
  constructor({ relay, roomsDirectory, auth, api, rest }) {
    Object.assign(this, { relay, roomsDirectory, auth, api, rest });
    this.child = null;
    this.port = 0;
  }
  async start() {
    const child = spawn(this.relay, ["serve-documents", this.roomsDirectory, this.auth, this.api, `127.0.0.1:${this.port}`], { stdio: ["ignore", "pipe", "pipe"] });
    this.child = child;
    this.exited = new Promise(resolve => child.once("close", (code, signal) => resolve({ code, signal })));
    this.stderr = "";
    child.stderr.on("data", bytes => { this.stderr = (this.stderr + bytes.toString()).slice(-8192); });
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const first = await Promise.race([lines.next(), this.exited.then(() => ({ done: true }))]);
    if (first.done) throw Error(`Relay did not start: ${this.stderr}`);
    const listening = JSON.parse(first.value);
    if (listening.kind !== "listening") throw Error(`Unexpected relay start line: ${first.value}`);
    // Keep the same port across restarts so clients reconnect to the same endpoint.
    this.port = Number(listening.address.split(":").pop());
    this.rest.endpoint = `http://${listening.address}`;
    child.stdout.resume();
    await until(() => this.rest.healthy(), 30_000, "the relay serves /health");
    return { pid: child.pid, address: listening.address };
  }
  async stop() {
    if (!this.child) throw Error("Relay is not running");
    this.child.kill("SIGTERM");
    const { code, signal } = await this.exited;
    this.child = null;
    if (code !== 0) throw Error(`Relay stopped with ${code ?? signal}: ${this.stderr}`);
    return { code };
  }
  async fenced() {
    return this.child === null && !(await this.rest.healthy());
  }
  async kill() {
    if (this.child && this.child.exitCode === null) {
      this.child.kill("SIGKILL");
      await this.exited;
    }
    this.child = null;
  }
}

function shell(command, env) {
  const result = spawnSync("/bin/sh", ["-c", command], { stdio: "inherit", env: { ...process.env, ...env }, timeout: 3_600_000 });
  if (result.status !== 0) throw Error(`Command failed (${result.status ?? result.signal}): ${command}`);
}

/** The owner's deployed relay, controlled through its service manager commands. */
export class RemoteTarget {
  constructor({ hooks, roomsDirectory, rest }) {
    Object.assign(this, { hooks, roomsDirectory, rest });
  }
  async start() {
    shell(this.hooks.start, { BREDITOR_REHEARSAL_ROOMS_DIR: this.roomsDirectory });
    await until(() => this.rest.healthy(), 180_000, "the relay serves /health");
    return { endpoint: this.rest.endpoint };
  }
  async stop() {
    shell(this.hooks.stop, { BREDITOR_REHEARSAL_ROOMS_DIR: this.roomsDirectory });
    await until(async () => !(await this.rest.healthy()), 180_000, "the relay stops serving");
    return {};
  }
  async fenced() {
    return !(await this.rest.healthy());
  }
  async kill() {}
}

/** Built-in cold copy, or the owner's backup and restore commands with the same contract. */
export function backupStorage({ hooks = {}, roomsDirectory }) {
  return {
    mechanism: hooks.backup ? "owner-commands" : "cold-copy",
    backup(cut) {
      if (hooks.backup) shell(hooks.backup, { BREDITOR_REHEARSAL_ROOMS_DIR: roomsDirectory, BREDITOR_REHEARSAL_BACKUP_TARGET: cut });
      else copyTree(roomsDirectory, join(cut, "rooms"));
    },
    restore(cut) {
      if (hooks.restore) shell(hooks.restore, { BREDITOR_REHEARSAL_ROOMS_DIR: roomsDirectory, BREDITOR_REHEARSAL_BACKUP_TARGET: cut });
      else copyTree(join(cut, "rooms"), roomsDirectory);
    },
  };
}
