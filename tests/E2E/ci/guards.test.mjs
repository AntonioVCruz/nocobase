import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  configured,
  redact,
  trusted,
  verifyDispatch,
  verifyInventory,
  verifyProfile,
  verifyRemote,
  verifyReport,
  verifyStatus,
} from './guards.mjs';

const config = JSON.parse(
  readFileSync(new URL('config.json', import.meta.url)),
);
test('configuration skips either missing value and whitespace', () => {
  for (const values of [
    ['', ''],
    ['', 'suite'],
    ['token', ''],
    ['  ', 'suite'],
  ])
    assert.equal(configured(...values), false);
  assert.equal(configured('token', 'suite'), true);
});
test('only explicit default-branch dispatch is trusted', () => {
  assert.equal(
    trusted({
      name: 'workflow_dispatch',
      ref: 'refs/heads/default',
      defaultBranch: 'default',
    }),
    true,
  );
  for (const name of ['pull_request', 'pull_request_target', 'push'])
    assert.equal(
      trusted({ name, ref: 'refs/heads/default', defaultBranch: 'default' }),
      false,
    );
  assert.equal(
    trusted({
      name: 'workflow_dispatch',
      ref: 'refs/heads/topic',
      defaultBranch: 'default',
    }),
    false,
  );
});
test('wrong identity, busy suite, retries and extra cases block dispatch', () => {
  const status = {
    status: 'Finished',
    type: 'WebDesktopChrome',
    detailsUrl: 'https://app.testrigor.com/suites/suite/runs/run',
  };
  verifyStatus(status, 'suite');
  assert.throws(() => verifyStatus(status, 'other'));
  assert.throws(() =>
    verifyStatus({ ...status, status: 'In progress' }, 'suite'),
  );
  const app = {
    _id: 'suite',
    public: true,
    type: 'WebDesktopChrome',
    preferences: {
      ...config.profile,
      aiPreferences: {
        autoHealReusableRules: 'DISABLED',
        autoHealSingleCommands: 'DISABLED',
        autoHealValidation: 'DISABLED',
      },
    },
  };
  verifyProfile(app, 'suite', config.profile);
  assert.throws(() =>
    verifyProfile({ ...app, parent: 'parent' }, 'suite', config.profile),
  );
  assert.throws(() =>
    verifyProfile(
      { ...app, preferences: { ...app.preferences, maximumNumerOfRetries: 1 } },
      'suite',
      config.profile,
    ),
  );
  verifyInventory(
    { last: true, totalElements: 0, content: [] },
    config.expectedCases,
  );
  assert.throws(() =>
    verifyInventory(
      { last: false, totalElements: 0, content: [] },
      config.expectedCases,
    ),
  );
  assert.throws(() =>
    verifyInventory(
      { last: true, totalElements: 1, content: [{ name: 'unrelated' }] },
      config.expectedCases,
    ),
  );
});
test('dispatch freezes target, definitions, variables, selection and revision', () => {
  const manifest = {
    target: config.target,
    label: config.label,
    branch: { name: 'topic', commit: 'a'.repeat(40) },
    cases: [
      { description: 'case', customSteps: 'check that page contains "Users"' },
    ],
    rules: [{ name: 'rule', steps: 'click "Users"' }],
    variables: { synthetic: 'value' },
  };
  const body = {
    url: manifest.target,
    labels: [manifest.label],
    branch: manifest.branch,
    baselineMutations: manifest.cases,
    ruleMutations: manifest.rules,
    storedValues: manifest.variables,
    settings: { httpProxyString: 'tunnel.testrigor.com:40000' },
  };
  verifyDispatch(body, manifest);
  for (const edit of [
    { url: 'https://other.example' },
    { explicitMutations: true },
    { labels: [] },
    { baselineMutations: [] },
    { branch: undefined },
    { storedValues: {} },
    { settings: { httpProxyString: 'untrusted:40000' } },
  ])
    assert.throws(() => verifyDispatch({ ...body, ...edit }, manifest));
});
test('stale reports, failures, missing cases and duplicate identities never pass', () => {
  const xml = `<testsuites><properties name="testSuiteId" value="suite"/><properties name="taskId" value="run"/><properties name="siteUrl" value="${config.target}"/>${[0, 1, 2, 3, 4].map((id) => `<testcase name="case"><properties name="testCaseUuid" value="id${id}"/></testcase>`).join('')}</testsuites>`;
  const ids = verifyReport(xml, 'suite', 'run', config.target);
  assert.throws(() => verifyReport(xml, 'suite', 'old', config.target));
  assert.throws(() =>
    verifyReport(xml + '<failure/>', 'suite', 'run', config.target),
  );
  assert.throws(() =>
    verifyReport(xml.replace('id4', 'id3'), 'suite', 'run', config.target),
  );
  const metadata = {
    id: 'run',
    applicationId: 'suite',
    url: config.target,
    status: 'Finished',
  };
  const page = {
    last: true,
    totalElements: 5,
    content: config.expectedCases.map((name, id) => ({
      name,
      testCaseUuid: ids[id],
      status: 'Passed',
      executions: [{ uuid: `flow${id}`, status: 'Passed' }],
    })),
  };
  verifyRemote(
    metadata,
    page,
    'suite',
    'run',
    config.target,
    config.expectedCases,
    ids,
  );
  assert.throws(() =>
    verifyRemote(
      { ...metadata, status: 'Failed' },
      page,
      'suite',
      'run',
      config.target,
      config.expectedCases,
      ids,
    ),
  );
  assert.throws(() =>
    verifyRemote(
      metadata,
      { ...page, content: page.content.slice(1) },
      'suite',
      'run',
      config.target,
      config.expectedCases,
      ids,
    ),
  );
});
test('tokens and signed URLs are removed from retained logs', () => {
  const value = redact(
    'secret https://s3.amazonaws.com/file?X-Amz-Signature=signed API - IP Origin: 192.0.2.1',
    'secret',
  );
  assert.ok(
    !value.includes('secret') &&
      !value.includes('signed API') &&
      !value.includes('192.0.2.1'),
  );
});
test('workflow does not expose secrets to PRs and uploads only the evidence directory', () => {
  const workflow = readFileSync(
    new URL('../../../.github/workflows/v3-testrigor-e2e.yml', import.meta.url),
    'utf8',
  );
  assert.ok(workflow.includes("github.event_name == 'workflow_dispatch'"));
  assert.ok(
    workflow.includes(
      "github.ref == format('refs/heads/{0}', github.event.repository.default_branch)",
    ),
  );
  assert.ok(workflow.includes('cancel-in-progress: false'));
  assert.ok(!workflow.includes('pull_request_target:'));
  assert.ok(workflow.includes('/evidence/'));
  const settings = [...workflow.matchAll(/(?:secrets|vars)\.([A-Z_]+)/gu)].map(
    (match) => match[1],
  );
  assert.deepEqual([...new Set(settings)].sort(), [
    'TESTRIGOR_CI_TOKEN',
    'TESTRIGOR_SUITE_ID',
  ]);
  for (const action of workflow.matchAll(/uses: [^@\s]+@([^\s]+)/gu))
    assert.match(action[1], /^[a-f0-9]{40}$/u);
});

test('the real CLI preload disables cancellation and rejects a second dispatch', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'nocobase-cli-guard-'));
  try {
    const manifest = {
      suite: 'suite',
      target: config.target,
      label: config.label,
      branch: { name: 'topic', commit: 'a'.repeat(40) },
      cases: [
        {
          description: config.expectedCases[0],
          customSteps: 'check that page contains "Users"',
        },
      ],
      rules: [{ name: 'rule', steps: 'click "Users"' }],
      variables: { synthetic: 'value' },
      evidence: directory,
    };
    const manifestPath = path.join(directory, 'manifest.json');
    writeFileSync(manifestPath, JSON.stringify(manifest));
    const preload = fileURLToPath(new URL('preload.cjs', import.meta.url));
    const source = `
      const assert = require('node:assert/strict');
      const manifest = require(process.env.NOCOBASE_E2E_MANIFEST);
      let starts = 0;
      globalThis.fetch = async (input, init = {}) => {
        const url = String(input);
        if (url.endsWith('/status')) return Response.json({status:'Finished',type:'WebDesktopChrome',detailsUrl:'https://app.testrigor.com/suites/suite/runs/old'});
        if (url.includes('/test_cases?')) return Response.json({data:{last:true,totalElements:0,content:[]}});
        assert.equal(JSON.parse(init.body).forceCancelPreviousTesting, false);
        starts++;
        return Response.json({taskId:'run'});
      };
      require(${JSON.stringify(preload)});
      (async () => {
        const body = {url:manifest.target,labels:[manifest.label],branch:manifest.branch,baselineMutations:manifest.cases,ruleMutations:manifest.rules,storedValues:manifest.variables,settings:{httpProxyString:'tunnel.testrigor.com:40000'},forceCancelPreviousTesting:true};
        const send = () => fetch('https://app.testrigor.com/api/v1/apps/suite/retest',{method:'POST',body:JSON.stringify(body)});
        await send();
        await assert.rejects(send, /second start/u);
        await assert.rejects(() => fetch('https://other.example/retest',{method:'POST'}), /Unexpected CLI endpoint/u);
        assert.equal(starts,1);
      })().catch(error => {console.error(error);process.exitCode=1});
    `;
    const child = spawnSync(process.execPath, ['-e', source], {
      env: { ...process.env, NOCOBASE_E2E_MANIFEST: manifestPath },
      encoding: 'utf8',
    });
    assert.equal(child.status, 0, child.stderr);
    assert.equal(
      JSON.parse(readFileSync(path.join(directory, 'dispatch-result.json')))
        .taskId,
      'run',
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
