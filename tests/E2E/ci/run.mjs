import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { parse } from 'yaml';
import {
  configured,
  redact,
  trusted,
  verifyInventory,
  verifyProfile,
  verifyRemote,
  verifyReport,
  verifyStatus,
} from './guards.mjs';
import { publicProfile } from './public-profile.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const config = JSON.parse(
  readFileSync(new URL('config.json', import.meta.url)),
);
const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH));
assert.ok(
  trusted({
    name: process.env.GITHUB_EVENT_NAME,
    ref: process.env.GITHUB_REF,
    defaultBranch: event.repository.default_branch,
  }),
  'Only an explicitly dispatched default-branch run may use credentials',
);
const token = process.env.TESTRIGOR_API_KEY;
const suite = process.env.TESTRIGOR_SUITE_ID;
assert.ok(configured(token, suite), 'Missing CI configuration');
assert.match(suite, /^[a-zA-Z0-9]+$/u);
assert.equal(
  process.platform,
  'linux',
  'The pinned tunnel guard supports Linux only',
);
const output = process.env.NOCOBASE_E2E_OUTPUT;
assert.ok(output && path.isAbsolute(output));
const evidence = path.join(output, 'evidence');
mkdirSync(evidence, { recursive: true });
const report = path.join(evidence, 'report.xml');
assert.ok(!existsSync(report), 'Refusing a stale report');
const variablesPath = path.join(output, 'variables.json');
const variables = JSON.parse(readFileSync(variablesPath));
const marker = path.join(root, 'local/default/.testrigor-fixture.json');
assert.equal(JSON.parse(readFileSync(marker)).run, process.env.GITHUB_RUN_ID);
const headers = {
  'auth-token': token,
  Accept: 'application/json',
  'User-Agent': 'NocoBase-E2E/1.0',
};
async function get(url) {
  const response = await fetch(url, {
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  });
  assert.equal(response.status, 200, 'testRigor read denied or unavailable');
  return response.json();
}
const api = `https://api2.testrigor.com/api/v1/apps/${suite}`;
let appProcess;
let cliExit = null;
let appLog;
const save = (name, value) =>
  writeFileSync(path.join(evidence, name), JSON.stringify(value, null, 2));
const secrets = [token, ...Object.values(variables)];
const clean = (value) =>
  secrets.reduce((text, secret) => redact(text, secret), String(value));
function log(stream, file) {
  let pending = '';
  stream.on('data', (chunk) => {
    pending += chunk.toString();
    const lines = pending.split('\n');
    pending = lines.pop();
    for (const line of lines) appendFileSync(file, clean(line) + '\n');
  });
  stream.on('end', () => {
    if (pending) appendFileSync(file, clean(pending));
  });
}
try {
  verifyStatus(
    await get(`https://app.testrigor.com/api/v1/apps/${suite}/status`),
    suite,
  );
  const publicApp = await publicProfile(suite);
  verifyProfile(publicApp, suite, config.profile);
  save('profile.json', {
    suite,
    public: true,
    profile: config.profile,
    aiRecovery: 'DISABLED',
    nodes: publicApp.testNodes?.length,
  });
  assert.equal(
    publicApp.testNodes?.length,
    1,
    'Exactly one browser node required',
  );
  verifyInventory(
    (await get(`${api}/test_cases?page=0&size=100`)).data,
    config.expectedCases,
  );
  const readYaml = (directory) =>
    readdirSync(path.join(root, directory))
      .filter((name) => name.endsWith('.yaml'))
      .map((name) => {
        const file = path.join(root, directory, name);
        return {
          file: path.relative(root, file),
          hash: createHash('sha256').update(readFileSync(file)).digest('hex'),
          name: name.slice(0, -5),
          data: parse(readFileSync(file, 'utf8')),
        };
      });
  const cases = readYaml('tests/E2E/test-cases');
  const rules = readYaml('tests/E2E/rules');
  assert.deepEqual(
    cases.map((item) => item.name).sort(),
    [...config.expectedCases].sort(),
  );
  assert.equal(rules.length, 6);
  // Use the installed CLI's own parser output format, verified against CLI 3.0.0.
  const manifest = {
    suite,
    target: config.target,
    label: config.label,
    branch: { name: process.env.TR_BRANCH, commit: process.env.TR_COMMIT },
    cases: cases.map((item) => ({ description: item.name, ...item.data })),
    rules: rules.map((item) => ({ name: item.name, ...item.data })),
    variables,
    evidence,
  };
  assert.ok(
    manifest.branch.name && /^[a-f0-9]{40}$/u.test(manifest.branch.commit),
  );
  save('fingerprint.json', {
    sourceSha: manifest.branch.commit,
    branch: manifest.branch.name,
    files: [...cases, ...rules].map(({ file, hash }) => ({ file, hash })),
    cli: config.cliVersion,
    node: process.version,
    target: config.target,
  });
  const manifestPath = path.join(output, 'manifest.json');
  writeFileSync(manifestPath, JSON.stringify(manifest), {
    flag: 'wx',
    mode: 0o600,
  });
  const childEnv = { ...process.env };
  for (const key of [
    'TESTRIGOR_API_KEY',
    'TESTRIGOR_AUTH_TOKEN',
    'TESTRIGOR_TOKEN',
    'NODE_OPTIONS',
  ])
    delete childEnv[key];
  appLog = path.join(evidence, 'fixture.log');
  appProcess = spawn('pnpm', ['dev'], {
    cwd: path.join(root, 'local/default'),
    env: {
      ...childEnv,
      APP_SERVER_HOST: '127.0.0.1',
      APP_SERVER_PORT: String(config.port),
    },
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  log(appProcess.stdout, appLog);
  log(appProcess.stderr, appLog);
  const readyUntil = Date.now() + 180000;
  let ready = false;
  while (Date.now() < readyUntil && appProcess.exitCode === null) {
    try {
      const response = await fetch(config.target, {
        signal: AbortSignal.timeout(3000),
      });
      const health = await fetch(new URL('/main/api/healthz', config.target), {
        signal: AbortSignal.timeout(3000),
      });
      if (response.status === 200 && health.status === 200) {
        ready = true;
        break;
      }
    } catch {
      /* Poll bounded local startup only; never retry a cloud execution. */
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  assert.ok(ready, 'Fixture readiness failed');
  const version = spawnSync('testrigor', ['--version'], {
    encoding: 'utf8',
    env: childEnv,
  });
  assert.equal(version.status, 0);
  assert.ok(
    version.stdout.includes(`/${config.cliVersion} `),
    'Unexpected CLI version',
  );
  const base = [
    'test-suite',
    'validate-syntax',
    suite,
    '--test-cases-path',
    'tests/E2E/test-cases/*.yaml',
    '--rules-path',
    'tests/E2E/rules/*.yaml',
    '--explicit-mutations',
  ];
  const cliEnv = { ...childEnv, TESTRIGOR_API_KEY: token };
  const validation = spawnSync('testrigor', base, {
    cwd: root,
    env: {
      ...cliEnv,
      NODE_OPTIONS: `--require=${path.join(root, 'tests/E2E/ci/validate-preload.cjs')}`,
    },
    encoding: 'utf8',
    timeout: 180000,
  });
  writeFileSync(
    path.join(evidence, 'validation.log'),
    clean((validation.stdout ?? '') + (validation.stderr ?? '')),
  );
  save('validation-exit.json', { exitCode: validation.status });
  assert.equal(validation.status, 0, 'Syntax validation failed');
  const validationRows = readFileSync(
    path.join(evidence, 'validation-responses.jsonl'),
    'utf8',
  )
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.equal(validationRows.length, 5);
  assert.ok(
    validationRows.every(
      (row) => row.httpStatus === 200 && row.status === 204 && row.errors === 0,
    ),
  );
  const args = [
    'test-suite',
    'run',
    suite,
    '--localhost',
    '--url',
    config.target,
    '--test-cases-path',
    'tests/E2E/test-cases/*.yaml',
    '--rules-path',
    'tests/E2E/rules/*.yaml',
    '--variables-path',
    variablesPath,
    '--labels',
    config.label,
    '--junit-report-save-path',
    report,
  ];
  const started = Date.now();
  const cli = spawn('testrigor', args, {
    cwd: root,
    env: {
      ...cliEnv,
      TR_BRANCH: manifest.branch.name,
      TR_COMMIT: manifest.branch.commit,
      NOCOBASE_E2E_MANIFEST: manifestPath,
      NODE_OPTIONS: `--require=${path.join(root, 'tests/E2E/ci/preload.cjs')}`,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  log(cli.stdout, path.join(evidence, 'cli.log'));
  log(cli.stderr, path.join(evidence, 'cli.log'));
  cliExit = await new Promise((resolve, reject) => {
    cli.once('error', reject);
    cli.once('close', resolve);
  });
  save('cli-exit.json', {
    exitCode: cliExit,
    startedUtc: new Date(started).toISOString(),
    returnedUtc: new Date().toISOString(),
  });
  const dispatch = JSON.parse(
    readFileSync(path.join(evidence, 'dispatch-result.json')),
  );
  assert.equal(dispatch.httpStatus, 200);
  assert.match(dispatch.taskId, /^[a-zA-Z0-9]+$/u);
  // Preserve failed-run metadata before judging the exit code.
  const metadata = await get(`${api}/runs/${dispatch.taskId}`);
  const flows = await get(
    `${api}/runs/${dispatch.taskId}/testcases?page=0&size=100`,
  );
  const remote = metadata.data;
  const page = flows.data;
  save(
    'run-metadata.json',
    Object.fromEntries(
      [
        'id',
        'applicationId',
        'status',
        'url',
        'createdAt',
        'startedAt',
        'finishedAt',
      ].map((key) => [key, remote[key]]),
    ),
  );
  save('run-cases.json', {
    totalElements: page.totalElements,
    last: page.last,
    content: page.content.map((item) => ({
      name: item.name,
      testCaseUuid: item.testCaseUuid,
      status: item.status,
      executions: item.executions.map((flow) => ({
        uuid: flow.uuid,
        status: flow.status,
      })),
    })),
  });
  const endProfile = await publicProfile(suite);
  verifyProfile(endProfile, suite, config.profile);
  assert.ok(statSync(report).mtimeMs >= started, 'Stale JUnit report');
  writeFileSync(report, clean(readFileSync(report, 'utf8')));
  assert.equal(cliExit, 0, 'Cloud execution failed; see preserved evidence');
  const ids = verifyReport(
    readFileSync(report, 'utf8'),
    suite,
    dispatch.taskId,
    config.target,
  );
  verifyRemote(
    remote,
    page,
    suite,
    dispatch.taskId,
    config.target,
    config.expectedCases,
    ids,
  );
  save('result.json', {
    runId: dispatch.taskId,
    cliExit,
    tests: ids.length,
    sourceSha: manifest.branch.commit,
    verdict:
      'CLI/JUnit passed; inspect exact remote case/flow and cleanup evidence before reliability credit',
  });
  console.log(
    `Completed run ${dispatch.taskId}. Actions evidence: https://github.com/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`,
  );
} catch (error) {
  save('failure.json', {
    message: clean(error.message),
    cliExit,
    utc: new Date().toISOString(),
  });
  console.error(clean(error.message));
  process.exitCode = cliExit && cliExit > 0 ? cliExit : 1;
} finally {
  let fixtureProcessStopped = true;
  if (appProcess?.pid) {
    try {
      process.kill(-appProcess.pid, 'SIGTERM');
    } catch (error) {
      if (error.code !== 'ESRCH') {
        process.exitCode = 1;
        fixtureProcessStopped = false;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
    try {
      process.kill(-appProcess.pid, 'SIGKILL');
    } catch (error) {
      if (error.code !== 'ESRCH') {
        process.exitCode = 1;
        fixtureProcessStopped = false;
      }
    }
  }
  for (const name of ['variables.json', 'manifest.json'])
    rmSync(path.join(output, name), { force: true });
  // Runner destruction removes the owned SQLite database; never upload config.yml, storage or CLI home.
  save('cleanup.json', {
    fixtureProcessStopped,
    ephemeralInputsRemoved: true,
    databaseScope: 'fresh hosted runner; discarded with runner',
  });
  const dispatchFile = path.join(evidence, 'dispatch-result.json');
  const dispatchedId = existsSync(dispatchFile)
    ? JSON.parse(readFileSync(dispatchFile)).taskId
    : null;
  const actionsUrl = `https://github.com/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`;
  if (dispatchedId && /^[a-zA-Z0-9]+$/u.test(dispatchedId))
    console.log(`Run ID: ${dispatchedId}`);
  console.log(`Actions evidence: ${actionsUrl}`);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `\nE2E wrapper: ${process.exitCode ? 'Failed' : 'Completed'}. Run ID: ${dispatchedId ?? 'No confirmed dispatch'}. [Actions evidence](${actionsUrl}).\n`,
    );
}
