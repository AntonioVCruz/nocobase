const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const original = globalThis.fetch;
const manifest = JSON.parse(
  fs.readFileSync(process.env.NOCOBASE_E2E_MANIFEST, 'utf8'),
);
let started = false;
globalThis.fetch = async (input, init = {}) => {
  const { verifyDispatch, verifyStatus, verifyInventory } =
    await import('./guards.mjs');
  const url = new URL(typeof input === 'string' ? input : input.url);
  const prefix = `/api/v1/apps/${manifest.suite}`;
  const method = init.method ?? 'GET';
  const headers = new Headers(init.headers);
  const download =
    url.href ===
    'https://testrigor-storage.s3.amazonaws.com/tunneling-client/2.3.15/trtc_2.3.15_linux_amd64.tar.gz';
  const status =
    url.origin === 'https://app.testrigor.com' &&
    url.pathname === `${prefix}/status`;
  const dispatch =
    url.origin === 'https://app.testrigor.com' &&
    url.pathname === `${prefix}/retest`;
  const junit =
    url.origin === 'https://api2.testrigor.com' &&
    new RegExp(`^${prefix}/runs/[a-zA-Z0-9]+/junit_report$`, 'u').test(
      url.pathname,
    );
  assert.ok(
    (method === 'GET' && (download || status || junit)) ||
      (method === 'POST' && dispatch),
    'Unexpected CLI endpoint',
  );
  if (download)
    assert.ok(
      !headers.has('auth-token'),
      'Do not forward credentials to downloads',
    );
  else
    headers.set('User-Agent', '@testrigor/testrigor-cli/3.0.0 (NocoBase E2E)');
  if (dispatch) {
    assert.ok(!started, 'A second start is prohibited');
    const body = JSON.parse(init.body);
    verifyDispatch(body, manifest);
    const get = async (endpoint) => {
      const response = await original(endpoint, { headers, redirect: 'error' });
      assert.equal(response.status, 200, 'Suite access denied');
      return response.json();
    };
    verifyStatus(
      await get(`https://app.testrigor.com${prefix}/status`),
      manifest.suite,
    );
    verifyInventory(
      (
        await get(
          `https://api2.testrigor.com${prefix}/test_cases?page=0&size=100`,
        )
      ).data,
      manifest.cases.map((item) => item.description),
    );
    body.forceCancelPreviousTesting = false;
    started = true;
    fs.writeFileSync(
      path.join(manifest.evidence, 'dispatch-attempt.json'),
      JSON.stringify({
        utc: new Date().toISOString(),
        suite: manifest.suite,
        target: manifest.target,
        caseCount: body.baselineMutations.length,
        cancellation: false,
      }),
    );
    init = { ...init, body: JSON.stringify(body) };
  }
  const response = await original(input, {
    ...init,
    headers,
    redirect: 'error',
  });
  if (dispatch) {
    const data = await response.clone().json();
    fs.writeFileSync(
      path.join(manifest.evidence, 'dispatch-result.json'),
      JSON.stringify({
        httpStatus: response.status,
        taskId: data.taskId ?? null,
        utc: new Date().toISOString(),
      }),
    );
  }
  return response;
};
