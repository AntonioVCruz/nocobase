const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const original = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  assert.equal(
    url,
    `https://api2.testrigor.com/api/v1/apps/${process.env.TESTRIGOR_SUITE_ID}/validate-syntax`,
  );
  assert.equal(init.method, 'POST');
  const body = JSON.parse(init.body);
  assert.equal(body.explicitMutations, true);
  assert.ok(!body.useSuiteParsingMode, 'Strict validation required');
  const headers = new Headers(init.headers);
  headers.set('User-Agent', '@testrigor/testrigor-cli/3.0.0 (NocoBase E2E)');
  const response = await original(input, {
    ...init,
    headers,
    redirect: 'error',
  });
  const value = await response.clone().json();
  fs.appendFileSync(
    path.join(
      process.env.NOCOBASE_E2E_OUTPUT,
      'evidence/validation-responses.jsonl',
    ),
    JSON.stringify({
      httpStatus: response.status,
      status: value.status,
      errors: value.data?.length ?? 0,
    }) + '\n',
  );
  return response;
};
