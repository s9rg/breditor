#!/usr/bin/env node
/**
 * Docker stand-in for the V1 `--remote` storage restore rehearsal (owner decision 2026-12-24).
 *
 * One command builds and runs the whole target from one commit and runs the commit's own driver
 * against it:
 *
 *   node scripts/remote-rehearsal-docker/run.mjs --commit SHA --out RECORD.json
 *     [--repo GIT_DIR] [--build-lock DIR] [--journal-entries N] [--keep-host-image] [--keep]
 *
 * - The relay and the native rehearsal client are built for x86_64-unknown-linux-gnu from SHA in an
 *   amd64 official `rust` container (Docker Desktop on Apple Silicon runs it under Rosetta).
 * - The target is a `--platform linux/amd64` Debian container running systemd as PID 1 with the
 *   reference unit (experiments/relay/deploy/breditor-relay.service) installed as its header says;
 *   the rooms directory /var/lib/breditor/rooms is on an ext4 named Docker volume.
 * - A MinIO container is the S3-compatible backup target. The driver's backup and restore command
 *   hooks are backup-to-s3.sh and restore-from-s3.sh (AWS CLI from the Debian archive).
 * - The driver runs inside the target as root, as `node scripts/storage-restore-rehearsal.mjs
 *   --remote` from SHA's checkout, and writes RECORD.json. This script writes the environment
 *   record next to it (RECORD.environment.json): images and digests, emulation, filesystem,
 *   packages, the unit's state and the record's SHA-256.
 *
 * Every container, volume and network it creates is named breditor-rehearsal-<run>-* and labelled
 * breditor-rehearsal=1, and all of them are removed at the end (--keep leaves them for
 * investigation). It never prunes and never touches anything it did not create. The pinned base
 * images are pulled by digest when missing and kept; the committed host image is removed unless
 * --keep-host-image. See docs/STORAGE_RESTORE_REHEARSAL.md ("Docker stand-in for the V1 target").
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const harness = dirname(fileURLToPath(import.meta.url));
const LABEL = "breditor-rehearsal=1";

/** The tag of the fallback built from minio.Dockerfile when minio/minio cannot be pulled. */
const MINIO_FROM_SOURCE = "breditor-rehearsal-minio:2025-09-07";
/** Docker Hub official images, plus the approved `minio/minio`, all pinned by digest. */
export const IMAGES = {
  debian: { reference: "docker.io/library/debian:bookworm-slim@sha256:8fc23199a66929a35c183c2592c022cd5a99f07fd512fc0e1b9cee4b7329fe2c", platform: "linux/amd64", use: "systemd host base (provision-host.sh)" },
  rust: { reference: "docker.io/library/rust:1.98.0-slim-bookworm@sha256:1469a27c125cb5a3aebfa4f4e4665d935b02fb72cc093b2c974b3d740e43f157", platform: "linux/amd64", use: "builds the relay and the native client for x86_64-unknown-linux-gnu" },
  node: { reference: "docker.io/library/node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e", platform: "linux/amd64", use: "source of the Node.js binary that runs the driver in the host" },
  minio: { reference: "docker.io/minio/minio@sha256:14cea493d9a34af32f524e538b8346cf79f3321eff8e708c1e2960462bd8936e", platform: null, use: "S3-compatible backup target (owner-approved exception)" },
};

/**
 * Target architectures. amd64 is the V1 Linux x64 target, run under Docker Desktop's Rosetta: Rosetta
 * reads /proc/sys/vm/mmap_min_addr and translates code at run time, which the reference unit forbids
 * (ProcSubset=pid, ProtectKernelTunables=yes, MemoryDenyWriteExecute=yes), so that run installs the
 * stand-in-only drop-in rosetta-standin.conf and records it. arm64 runs natively with the exact
 * reference unit (owner decision 2026-12-27: run both).
 */
export const ARCHES = {
  amd64: { platform: "linux/amd64", rustTarget: "x86_64-unknown-linux-gnu", rosettaDropIn: true },
  arm64: { platform: "linux/arm64", rustTarget: "aarch64-unknown-linux-gnu", rosettaDropIn: false },
};

export function parseArguments(argv) {
  const options = { keep: false, keepHostImage: false, arch: "amd64" };
  const values = { "--commit": "commit", "--out": "out", "--repo": "repo", "--build-lock": "buildLock", "--journal-entries": "journalEntries", "--arch": "arch" };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (values[flag]) {
      const value = argv[index += 1];
      if (value === undefined || value.startsWith("--")) throw Error(`${flag} needs a value`);
      options[values[flag]] = value;
    } else if (flag === "--keep") options.keep = true;
    else if (flag === "--keep-host-image") options.keepHostImage = true;
    else throw Error(`Unknown argument ${flag}`);
  }
  if (!options.commit) throw Error("--commit SHA is required: the commit under test");
  if (!options.out || !options.out.endsWith(".json")) throw Error("--out RECORD.json is required");
  if (!ARCHES[options.arch]) throw Error("--arch must be amd64 or arm64");
  if (options.journalEntries !== undefined && !/^[1-9][0-9]*$/u.test(options.journalEntries)) throw Error("--journal-entries must be a positive integer");
  return options;
}

/** The environment record's path next to the driver's record. */
export function environmentPath(out) {
  return out.replace(/\.json$/u, ".environment.json");
}

const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const log = message => process.stderr.write(`[remote-rehearsal-docker] ${message}\n`);

function docker(args, { allowFailure = false, input } = {}) {
  try {
    return execFileSync("docker", args, { encoding: "utf8", input, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 }).trim();
  } catch (error) {
    if (allowFailure) return null;
    throw Error(`docker ${args.join(" ")} failed: ${error.stderr ?? error.message}`);
  }
}

/** A docker command whose output streams to this terminal (long builds and the driver itself). */
function dockerStreaming(args) {
  const result = spawnSync("docker", args, { stdio: ["ignore", "inherit", "inherit"] });
  return result.status ?? 1;
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  const arch = ARCHES[options.arch];
  const platform = arch.platform;
  // On an x86-64 machine the amd64 target runs natively, with the exact reference unit.
  const native = process.arch === (options.arch === "amd64" ? "x64" : "arm64");
  const rosetta = arch.rosettaDropIn && !native;
  const out = resolve(options.out);
  if (existsSync(out)) throw Error(`${out} exists; choose a new record path`);
  if (!existsSync(dirname(out))) throw Error(`${dirname(out)} does not exist`);
  const repo = resolve(options.repo ?? execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: harness, encoding: "utf8" }).trim());
  const commit = execFileSync("git", ["--git-dir", repo, "rev-parse", "--verify", `${options.commit}^{commit}`], { encoding: "utf8" }).trim();
  const server = docker(["version", "-f", "{{.Server.Version}} {{.Server.Os}}/{{.Server.Arch}}"]);
  const run = `${commit.slice(0, 8)}-${randomBytes(3).toString("hex")}`;
  const prefix = `breditor-rehearsal-${run}`;
  const labels = ["--label", LABEL, "--label", `breditor-rehearsal.run=${run}`];
  const created = { containers: [], volumes: [], networks: [] };
  const scratch = mkdtempSync(join(tmpdir(), "breditor-remote-rehearsal-"));
  const environment = {
    format: "breditor/remote-rehearsal-docker-environment", formatVersion: 1,
    kind: options.arch === "amd64" && native ? "Docker stand-in, native linux/amd64 with the exact reference unit (the V1 Linux x64 architecture)"
      : options.arch === "amd64" ? "Docker stand-in for the V1 Linux x64 VM target (owner decision 2026-12-24), Rosetta drop-in (owner decision 2026-12-27)"
      : "Docker stand-in, native linux/arm64 with the exact reference unit (owner decision 2026-12-27)",
    arch: options.arch, rustTarget: arch.rustTarget,
    run, commit, startedAt: new Date().toISOString(), docker: server, images: {}, phases: {},
  };
  const phase = async (name, body) => {
    const started = Date.now();
    log(`${name}...`);
    try {
      return await body();
    } finally {
      environment.phases[name] = { milliseconds: Date.now() - started };
    }
  };
  const volume = name => {
    const full = `${prefix}-${name}`;
    docker(["volume", "create", ...labels, full]);
    created.volumes.push(full);
    return full;
  };
  const container = (name, args) => {
    const full = `${prefix}-${name}`;
    created.containers.push(full);
    docker(["run", "-d", "--name", full, ...labels, ...args]);
    return full;
  };
  const once = (args, what) => {
    const status = dockerStreaming(["run", "--rm", ...labels, ...args]);
    if (status !== 0) throw Error(`${what} failed with exit status ${status}`);
  };
  let driverStatus = null;
  let hostImage = null;
  let removeHostImage = false;
  try {
    // ------------------------------------------------------------ pinned images
    let minioImage = IMAGES.minio.reference;
    await phase("images", () => {
      for (const [name, { reference, platform, use }] of Object.entries(IMAGES)) {
        // Every pinned reference is a multi-arch index; the run's architecture picks the manifest.
        const platformArgs = platform ? ["--platform", arch.platform] : [];
        // `image inspect --platform` needs a recent Docker, and a native run needs no choice of variant.
        const inspectArgs = native ? [] : platformArgs;
        let present = docker(["image", "inspect", ...inspectArgs, reference], { allowFailure: true }) !== null;
        if (!present) {
          log(`pulling ${reference}`);
          present = docker(["pull", "-q", ...platformArgs, reference], { allowFailure: name === "minio" }) !== null;
        }
        if (!present) {
          log("minio/minio cannot be pulled; building the same release from source");
          const status = dockerStreaming(["build", "-q", "-t", MINIO_FROM_SOURCE, "-f", join(harness, "minio.Dockerfile"), harness]);
          if (status !== 0) throw Error(`building MinIO failed with exit status ${status}`);
          minioImage = MINIO_FROM_SOURCE;
        }
        const used = name === "minio" ? minioImage : reference;
        const inspect = JSON.parse(docker(["image", "inspect", ...inspectArgs, used]))[0];
        environment.images[name] = { reference: used, platform: platform ? arch.platform : `${inspect.Os}/${inspect.Architecture}`, architecture: inspect.Architecture, id: inspect.Id, created: inspect.Created, use };
      }
    });

    // Docker Desktop must still translate x86-64 (Rosetta or QEMU binfmt handlers). A privileged
    // systemd container that runs systemd-binfmt.service flushes the VM's handlers; provision-host.sh
    // masks it, and this check runs again once the host has booted.
    if (options.arch === "amd64") amd64Works("before the run");

    // ------------------------------------------------------------ host image
    hostImage = `breditor-rehearsal-host-${options.arch}:${sha256(readFileSync(join(harness, "provision-host.sh"))).slice(0, 12)}`;
    await phase("host-image", () => {
      if (docker(["image", "inspect", hostImage], { allowFailure: true }) !== null) {
        log(`reusing ${hostImage}`);
        removeHostImage = !options.keepHostImage;
        return;
      }
      const stage = volume("stage");
      once(["--platform", platform, "--network", "none", "-v", `${stage}:/out`, IMAGES.node.reference, "cp", "/usr/local/bin/node", "/out/node"], "copying Node.js");
      const provision = `${prefix}-provision`;
      created.containers.push(provision);
      const status = dockerStreaming(["run", "--name", provision, ...labels, "--platform", platform, "-v", `${stage}:/opt/stage:ro`,
        "-v", `${join(harness, "provision-host.sh")}:/provision.sh:ro`, IMAGES.debian.reference, "sh", "/provision.sh"]);
      if (status !== 0) throw Error(`provisioning the host failed with exit status ${status}`);
      docker(["commit", "--change", `LABEL ${LABEL}`, "--change", "STOPSIGNAL SIGRTMIN+3", "--change", 'CMD ["/sbin/init"]', provision, hostImage]);
      removeHostImage = !options.keepHostImage;
    });
    environment.images.host = { reference: hostImage, id: docker(["image", "inspect", "-f", "{{.Id}}", hostImage]), base: "debian", provision: "scripts/remote-rehearsal-docker/provision-host.sh" };

    // ------------------------------------------------------------ source and build
    const src = volume("src");
    await phase("source", () => once(["--platform", platform, "--network", "none", "-v", `${repo}:/repo.git:ro`, "-v", `${src}:/src`, hostImage, "sh", "-c",
      `set -e; cd /src; git init -q; git fetch -q --depth 1 file:///repo.git ${commit}; git checkout -q --detach FETCH_HEAD; test "$(git rev-parse HEAD)" = ${commit}; test -z "$(git status --porcelain)"`],
    "checking out the commit"));
    const bin = volume("bin");
    await phase("build", async () => {
      let lock = null;
      if (options.buildLock) {
        lock = resolve(options.buildLock);
        for (;;) {
          try {
            mkdirSync(lock);
            writeFileSync(join(lock, "owner"), `remote-rehearsal-docker ${run}\n`);
            break;
          } catch (error) {
            if (error.code !== "EEXIST") throw error;
            log(`waiting for the build lock ${lock}`);
            await new Promise(done => setTimeout(done, 60_000));
          }
        }
      }
      try {
        const cargo = volume("cargo");
        once(["--platform", platform, "-v", `${src}:/src:ro`, "-v", `${cargo}:/cargo`, "-v", `${bin}:/out`,
          "-e", "RUSTUP_TOOLCHAIN=1.98.0", "-e", "CARGO_INCREMENTAL=0", "-e", "CARGO_HOME=/cargo/home", "-e", "CARGO_TARGET_DIR=/cargo/target", "-w", "/src",
          IMAGES.rust.reference, "sh", "-c",
          "set -e; rustc -vV; cargo build --locked --release --features server --manifest-path experiments/relay/Cargo.toml " +
          "--bin breditor-collab-relay --example rehearsal_native_client; " +
          "install -m 0755 /cargo/target/release/breditor-collab-relay /cargo/target/release/examples/rehearsal_native_client /out/"], "the relay build");
        // The build tree is large; free it before the run.
        if (!options.keep) {
          docker(["volume", "rm", cargo]);
          created.volumes.splice(created.volumes.indexOf(cargo), 1);
        }
      } finally {
        if (lock && readFileSync(join(lock, "owner"), "utf8").includes(run)) rmSync(lock, { recursive: true, force: true });
      }
    });

    // ------------------------------------------------------------ object store and target
    const network = `${prefix}-net`;
    docker(["network", "create", ...labels, network]);
    created.networks.push(network);
    const s3 = {
      AWS_ACCESS_KEY_ID: `rehearsal${randomBytes(6).toString("hex")}`,
      AWS_SECRET_ACCESS_KEY: randomBytes(24).toString("hex"),
      AWS_DEFAULT_REGION: "us-east-1",
      BREDITOR_REHEARSAL_S3_ENDPOINT: "http://minio:9000",
      BREDITOR_REHEARSAL_S3_BUCKET: "breditor-rooms-backup",
    };
    const minioEnv = join(scratch, "minio.env");
    writeFileSync(minioEnv, `MINIO_ROOT_USER=${s3.AWS_ACCESS_KEY_ID}\nMINIO_ROOT_PASSWORD=${s3.AWS_SECRET_ACCESS_KEY}\n`, { mode: 0o600 });
    const minioData = volume("minio-data");
    const minio = container("minio", ["--network", network, "--network-alias", "minio", "--env-file", minioEnv, "-v", `${minioData}:/data`,
      minioImage, "server", "/data", "--address", ":9000", "--quiet"]);
    const rooms = volume("rooms");
    const backup = volume("backup");
    const outDirectory = dirname(out);
    const host = container("host", ["--platform", platform, "--hostname", "breditor-rehearsal-host", "--privileged", "--cgroupns=private",
      "--tmpfs", "/run", "--tmpfs", "/run/lock", "--network", network,
      "-v", `${rooms}:/var/lib/breditor`, "-v", `${backup}:/srv/backup`, "-v", `${bin}:/opt/breditor/bin:ro`, "-v", `${src}:/opt/breditor/src:ro`,
      "-v", `${harness}:/opt/harness:ro`, "-v", `${outDirectory}:/out`, hostImage]);
    const envFile = join(scratch, "host.env");
    writeFileSync(envFile, Object.entries(s3).map(([key, value]) => `${key}=${value}\n`).join(""), { mode: 0o600 });
    const exec = (script, { allowFailure = false } = {}) => docker(["exec", "--env-file", envFile, host, "bash", "-c", script], { allowFailure });
    await new Promise(done => setTimeout(done, 5_000));
    if (options.arch === "amd64") amd64Works("after the systemd host booted");
    const address = docker(["inspect", "-f", `{{(index .NetworkSettings.Networks "${network}").IPAddress}}`, host]);
    await phase("setup-target", () => {
      const status = dockerStreaming(["exec", "--env-file", envFile, ...(rosetta ? ["-e", "BREDITOR_REHEARSAL_ROSETTA_DROPIN=1"] : []),
        host, "/opt/harness/setup-target.sh", address]);
      if (status !== 0) throw Error(`setting up the target failed with exit status ${status}: ${exec("journalctl -u breditor-relay -o cat --no-pager | tail -20", { allowFailure: true })}`);
    });

    // ------------------------------------------------------------ environment facts
    const relayPid = exec("systemctl show -p MainPID --value breditor-relay");
    environment.target = {
      address, endpoint: `https://${address}:8443`,
      kernel: exec("uname -srm"),
      osRelease: exec(". /etc/os-release && echo \"$PRETTY_NAME\""),
      // An x86-64 process maps Docker Desktop's Rosetta runtime when Rosetta translates it.
      emulation: {
        rosettaMapped: exec("grep -c /run/rosetta/rosetta /proc/self/maps || true") !== "0",
        cpuModel: exec("grep -m1 'model name' /proc/cpuinfo | cut -d: -f2- | sed 's/^ //'"),
        userspaceMachine: exec("uname -m"),
      },
      roomsFilesystem: {
        path: "/var/lib/breditor/rooms",
        dfT: exec("df -T /var/lib/breditor/rooms"),
        statF: exec("stat -f /var/lib/breditor/rooms"),
        mount: exec("grep ' /var/lib/breditor ' /proc/mounts"),
        dockerVolume: rooms,
      },
      backupFilesystem: { path: "/srv/backup", dfT: exec("df -T /srv/backup"), dockerVolume: backup },
      systemd: exec("systemctl --version | head -1"),
      unit: {
        installedFrom: "experiments/relay/deploy/breditor-relay.service (10.0.0.5:8443 replaced with the container address, nothing else)",
        diffFromReference: exec("diff /opt/breditor/src/experiments/relay/deploy/breditor-relay.service /etc/systemd/system/breditor-relay.service || true"),
        // Only on amd64: the stand-in-only drop-in Rosetta needs (empty on arm64).
        dropIns: exec("cat /etc/systemd/system/breditor-relay.service.d/*.conf 2>/dev/null || true"),
        state: exec("systemctl show breditor-relay -p ActiveState,SubState,User,Result | tr '\\n' ' '"),
        user: exec(`ps -o user= -p ${relayPid}`),
        confinement: exec(`grep -E '^(Seccomp|NoNewPrivs|CapEff):' /proc/${relayPid}/status | tr '\\n' ' ' | tr -s '\\t ' ' '`),
        security: exec("systemd-analyze security --no-pager breditor-relay.service 2>/dev/null | tail -1", { allowFailure: true }),
        listening: exec("journalctl -u breditor-relay -o cat --no-pager | grep -m1 '\"kind\":\"listening\"'", { allowFailure: true }),
      },
      relaySha256: exec("sha256sum /usr/local/bin/breditor-collab-relay | cut -d' ' -f1"),
      nativeClientSha256: exec("sha256sum /opt/breditor/bin/rehearsal_native_client | cut -d' ' -f1"),
      relayFile: exec("file -b /usr/local/bin/breditor-collab-relay 2>/dev/null || od -An -tx1 -j18 -N2 /usr/local/bin/breditor-collab-relay"),
      node: exec("node --version"),
      awsCli: exec("aws --version 2>&1"),
      packages: readPackages(exec("cat /opt/packages.txt")),
    };
    environment.objectStore = {
      image: minioImage, version: docker(["exec", minio, "minio", "--version"]).split("\n")[0],
      endpoint: s3.BREDITOR_REHEARSAL_S3_ENDPOINT, bucket: s3.BREDITOR_REHEARSAL_S3_BUCKET,
      backupCommand: "/opt/harness/backup-to-s3.sh", restoreCommand: "/opt/harness/restore-from-s3.sh",
    };

    // ------------------------------------------------------------ the rehearsal
    const label = (options.arch === "amd64" && native
      ? "Docker stand-in, native linux/amd64 container with the exact reference systemd unit, "
      : options.arch === "amd64"
      ? "Docker stand-in for the V1 Linux x64 VM (owner decision 2026-12-24): linux/amd64 container under Docker Desktop Rosetta, reference systemd unit plus the stand-in-only Rosetta drop-in (ProcSubset=all, ProtectKernelTunables=no, MemoryDenyWriteExecute=no), "
      : "Docker stand-in, native linux/arm64 container with the exact reference systemd unit, ") +
      `ext4 rooms volume, MinIO S3-compatible backups via the AWS CLI; commit ${commit.slice(0, 12)}`;
    const driverEnv = join(scratch, "driver.env");
    writeFileSync(driverEnv, Object.entries({
      ...s3,
      BREDITOR_REHEARSAL_ENDPOINT: `https://${address}:8443`,
      BREDITOR_REHEARSAL_ORIGIN: "https://app.breditor-rehearsal.test",
      BREDITOR_REHEARSAL_ROOMS_DIR: "/var/lib/breditor/rooms",
      BREDITOR_REHEARSAL_BACKUP_DIR: "/srv/backup",
      BREDITOR_REHEARSAL_TOKENS: "/root/rehearsal/tokens.json",
      BREDITOR_REHEARSAL_STOP_COMMAND: "systemctl stop breditor-relay",
      BREDITOR_REHEARSAL_START_COMMAND: "systemctl start breditor-relay",
      BREDITOR_REHEARSAL_BACKUP_COMMAND: "/opt/harness/backup-to-s3.sh",
      BREDITOR_REHEARSAL_RESTORE_COMMAND: "/opt/harness/restore-from-s3.sh",
      BREDITOR_REHEARSAL_RELAY_BINARY: "/usr/local/bin/breditor-collab-relay",
      BREDITOR_REHEARSAL_TARGET_LABEL: label,
      BREDITOR_REHEARSAL_CONFIRM_WIPE: "/var/lib/breditor/rooms",
      NODE_EXTRA_CA_CERTS: "/root/rehearsal/ca.pem",
    }).map(([key, value]) => `${key}=${value}\n`).join(""), { mode: 0o600 });
    await phase("rehearsal", () => {
      driverStatus = dockerStreaming(["exec", "--env-file", driverEnv, "-w", "/opt/breditor/src", host,
        "node", "scripts/storage-restore-rehearsal.mjs", "--remote", "--native-client", "/opt/breditor/bin/rehearsal_native_client",
        ...(options.journalEntries ? ["--journal-entries", options.journalEntries] : []), "--out", `/out/${basename(out)}`]);
    });
    environment.driverExitStatus = driverStatus;
    // The driver runs as root in the host; on Linux its record keeps that owner and its private mode.
    exec(`chmod a+r /out/${basename(out)}`, { allowFailure: true });
    environment.objectStore.objects = exec(`aws --endpoint-url "$BREDITOR_REHEARSAL_S3_ENDPOINT" s3 ls --recursive "s3://$BREDITOR_REHEARSAL_S3_BUCKET"`, { allowFailure: true });
    environment.target.unitAfter = exec("systemctl show breditor-relay -p ActiveState,SubState,NRestarts,Result | tr '\\n' ' '", { allowFailure: true });
    environment.target.journalTail = (exec("journalctl -u breditor-relay -o cat --no-pager | grep -v '^{' | tail -40", { allowFailure: true }) ?? "").split("\n");
    if (existsSync(out)) {
      const bytes = readFileSync(out);
      const record = JSON.parse(bytes);
      environment.record = {
        path: basename(out), sha256: sha256(bytes), bytes: statSync(out).size, passed: record.passed, checks: { total: record.checks?.total, failed: record.checks?.failed },
        objectives: record.objectives, sourceCommit: record.source?.commit, sourceDirty: record.source?.dirty,
      };
    }
  } finally {
    environment.finishedAt = new Date().toISOString();
    if (!options.keep) {
      for (const name of created.containers.reverse()) docker(["rm", "-f", "-v", name], { allowFailure: true });
      for (const name of created.networks) docker(["network", "rm", name], { allowFailure: true });
      for (const name of created.volumes) docker(["volume", "rm", "-f", name], { allowFailure: true });
      if (hostImage && removeHostImage) docker(["image", "rm", hostImage], { allowFailure: true });
    } else {
      log(`kept: ${[...created.containers, ...created.networks, ...created.volumes].join(" ")}`);
    }
    environment.cleanup = {
      removed: options.keep ? [] : [...created.containers, ...created.networks, ...created.volumes, ...(removeHostImage ? [hostImage] : [])],
      keptImages: Object.values(IMAGES).map(image => image.reference).concat(removeHostImage || !hostImage ? [] : [hostImage]),
    };
    rmSync(scratch, { recursive: true, force: true });
    writeFileSync(environmentPath(out), JSON.stringify(environment, null, 2) + "\n");
    log(`environment record: ${environmentPath(out)}`);
  }
  if (driverStatus !== 0) process.exitCode = driverStatus ?? 1;
}

/** Refuses to go on when a fresh linux/amd64 container cannot exec (the VM lost its x86-64 binfmt handlers). */
function amd64Works(when) {
  const result = spawnSync("docker", ["run", "--rm", "--label", LABEL, "--platform", "linux/amd64", "--network", "none", IMAGES.debian.reference, "true"], { encoding: "utf8" });
  if (result.status !== 0) {
    throw Error(`linux/amd64 containers cannot run ${when}: ${result.stderr.trim()}. Docker Desktop's x86-64 emulation ` +
      "(binfmt_misc handlers) is missing; restarting Docker Desktop registers it again.");
  }
}

function readPackages(text) {
  const wanted = ["systemd", "procps", "awscli", "openssl", "git", "ca-certificates", "libstdc++6", "tar", "coreutils", "python3"];
  return Object.fromEntries(text.split("\n").map(line => line.split("=")).filter(([name]) => wanted.includes(name)));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    process.stderr.write(`[remote-rehearsal-docker] ${error.stack ?? error}\n`);
    process.exitCode = 1;
  });
}
