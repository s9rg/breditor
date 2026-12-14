/** Observe a disposable native relay through clean shutdown. */
import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {readFileSync, readdirSync} from 'node:fs';
import {cpus, release} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';

export function coldStartHost() {
  const processors = cpus();
  return {platform: process.platform, arch: process.arch, cpu: processors[0]?.model,
    logicalCpus: processors.length, osRelease: release(), node: process.version,
    githubActions: process.env.GITHUB_ACTIONS === 'true', runnerEnvironment: process.env.RUNNER_ENVIRONMENT};
}

export function assertColdStartReferenceHost({platform, arch, cpu, logicalCpus, githubActions, runnerEnvironment}) {
  const mac = platform === 'darwin' && arch === 'arm64' && cpu === 'Apple M1 Pro';
  const hostedLinux = platform === 'linux' && arch === 'x64' && logicalCpus === 4 &&
    githubActions === true && runnerEnvironment === 'github-hosted' && /^(?:AMD EPYC|Intel(?:\(R\))? Xeon)\b/i.test(cpu);
  assert.ok(mac || hostedLinux,
    'The V1 cold-start budget requires Apple M1 Pro macOS or a four-vCPU x86-64 GitHub-hosted Linux runner with AMD EPYC or Intel Xeon. Use --observe-portable-cold-start for diagnostics on other hardware.');
}

export function evaluateColdStartBudget(reports) {
  const walFiles = 129;
  const maxListeningMs = 250;
  const failures = [];
  for (const mode of ['source', 'installed']) {
    const sample = reports[mode]?.coldStartMemory;
    if (!sample) {
      failures.push(`${mode} cold-start receipt is missing`);
      continue;
    }
    if (sample.walFiles !== walFiles) {
      failures.push(`${mode} cold-start fixture had ${sample.walFiles} WAL files, expected ${walFiles}`);
    }
    if (!Number.isFinite(sample.listeningMs) || sample.listeningMs <= 0 || sample.listeningMs > maxListeningMs) {
      failures.push(`${mode} cold start took ${sample.listeningMs} ms, expected a positive duration up to ${maxListeningMs} ms`);
    }
    if (sample.exactWalReplay !== true || sample.exactHistoriesAndReceipts !== true || sample.replayedWithoutSubmissions !== true) {
      failures.push(`${mode} cold start lacks exact replay evidence`);
    }
  }
  return {walFiles, maxListeningMs, passed: failures.length === 0, failures};
}

function walInventory(parent) {
  const rows = [];
  for (const directory of ['source-native', 'successor', 'final']) {
    for (const name of readdirSync(join(parent, directory)).sort()) {
      if (!/^g-[a-f0-9]+\.wal$/.test(name)) continue;
      const bytes = readFileSync(join(parent, directory, name));
      rows.push({directory, name, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex')});
    }
  }
  assert.ok(rows.length > 64, 'The measured chain must include both full predecessors');
  return rows;
}

const linuxRssField = 'breditor-maximum-resident-kib';

export function coldStartMaximumResidentBytes(platform, stderr) {
  const linux = platform === 'linux';
  assert.ok(linux || platform === 'darwin', 'Native cold-start metrics require macOS or Linux');
  const pattern = linux ? new RegExp(`^${linuxRssField}=(\\d+)$`, 'gm') : /^\s*(\d+) +maximum resident set size$/gm;
  const rows = [...stderr.matchAll(pattern)];
  const bytes = rows.length === 1 ? Number(rows[0][1]) * (linux ? 1024 : 1) : NaN;
  assert.ok(Number.isSafeInteger(bytes) && bytes > 0, `Missing or invalid native peak RSS: ${stderr}`);
  return bytes;
}

function directChildren(parent, linux) {
  return execFileSync('/bin/ps', [linux ? '-e' : '-ax', '-o', 'pid=,ppid=,pgid=,rss='], {encoding: 'utf8', timeout: 5000})
    .trim().split('\n').map(row => row.trim().split(/\s+/).map(Number))
    .filter(([, parentPid]) => parentPid === parent);
}

async function waitForClose(closed) {
  let timeout;
  try {
    return await Promise.race([closed, new Promise((_, reject) => {
      timeout = setTimeout(() => reject(Error('Measured relay process group did not close')), 5000);
    })]);
  } finally { clearTimeout(timeout); }
}

export async function measureSegmentColdStart(executable, parent) {
  const linux = process.platform === 'linux';
  assert.ok(linux || process.platform === 'darwin', 'Native cold-start metrics require macOS or Linux');
  const timeArgs = linux ? [`--format=${linuxRssField}=%M`, '--'] : ['-l'];
  const inventory = walInventory(parent);
  const args = [...timeArgs, executable, parent, 'final', '127.0.0.1:0'];
  const options = {stdio: ['pipe', 'pipe', 'pipe'], detached: true, env: {...process.env, LC_ALL: 'C'}};
  const started = performance.now();
  const wrapper = spawn('/usr/bin/time', args, options);
  const closed = new Promise(resolve => wrapper.once('close', (code, signal) => resolve({code, signal})));
  const lines = createInterface({input: wrapper.stdout});
  const deadline = AbortSignal.timeout(30_000);
  let stderr = '', endInput, cleanExit = false;
  wrapper.on('error', error => { stderr += String(error); });
  wrapper.stdin.on('error', () => {});
  wrapper.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-16_384); });
  try {
    const [line] = await Promise.race([
      once(lines, 'line', {signal: deadline}),
      closed.then(result => { throw Error(`Measured relay exited before listening (${result.code}): ${stderr}`); }),
    ]);
    const listening = JSON.parse(line);
    assert.equal(listening.kind, 'listening');
    assert.match(listening.address, /^127\.0\.0\.1:\d+$/);
    const listeningMs = performance.now() - started;
    // `time` has exactly one direct child. Measure and stop only that native process.
    const native = directChildren(wrapper.pid, linux);
    assert.equal(native.length, 1);
    const [[pid, , group, residentKiB]] = native;
    assert.equal(group, wrapper.pid);
    assert.ok(residentKiB > 0);
    process.kill(pid, 'SIGINT');
    // Let graceful server shutdown win before retiring the fixture's blocked stdin reader.
    endInput = setTimeout(() => wrapper.stdin.end(), 100);
    const [code, signal] = await once(wrapper, 'exit', {signal: deadline});
    await waitForClose(closed);
    assert.deepEqual({code, signal}, {code: 0, signal: null}, stderr);
    cleanExit = true;
    const maximumResidentBytes = coldStartMaximumResidentBytes(process.platform, stderr);
    assert.deepEqual(walInventory(parent), inventory, 'A measured replay must leave every retained WAL byte unchanged');
    return {walFiles: inventory.length, walBytes: inventory.reduce((sum, file) => sum + file.bytes, 0),
      walInventorySha256: createHash('sha256').update(JSON.stringify(inventory)).digest('hex'),
      listeningMs, residentAtListeningBytes: residentKiB * 1024, maximumResidentBytes,
      exactWalReplay: true};
  } finally {
    lines.close();
    clearTimeout(endInput);
    wrapper.stdin.end();
    // The child can still own inherited pipes after an abnormal wrapper exit.
    if (!cleanExit && wrapper.pid) {
      try { process.kill(-wrapper.pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
    }
    try { await waitForClose(closed); } finally { wrapper.stdout.destroy(); wrapper.stderr.destroy(); }
  }
}
