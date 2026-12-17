import assert from 'node:assert/strict';

export function configured(token, suite) {
  return Boolean(token?.trim() && suite?.trim());
}

export function trusted(event) {
  return (
    event.name === 'workflow_dispatch' &&
    event.ref === `refs/heads/${event.defaultBranch}`
  );
}

export function verifyProfile(app, suite, expected) {
  assert.equal(app?._id, suite, 'Suite identity mismatch');
  assert.equal(
    app.public,
    true,
    'This public-data harness requires a public suite',
  );
  assert.equal(app.type, 'WebDesktopChrome', 'Expected desktop Chrome');
  assert.ok(!app.parent, 'Inherited suites are not supported');
  assert.ok(
    !app.preferences?.inheritTestCases,
    'Inherited cases are not supported',
  );
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(
      app.preferences?.[key],
      value,
      `Unverified execution preference: ${key}`,
    );
  }
  for (const key of [
    'autoHealReusableRules',
    'autoHealSingleCommands',
    'autoHealValidation',
  ]) {
    assert.equal(
      app.preferences?.aiPreferences?.[key],
      'DISABLED',
      'Automatic recovery must be disabled',
    );
  }
  assert.ok(
    !app.preferences.customCookies && !app.preferences.extraHeaders,
    'Custom credentials are not supported',
  );
}

export function verifyStatus(status, suite) {
  assert.equal(
    status.status,
    'Finished',
    'Suite is already running; do not cancel it',
  );
  assert.equal(status.type, 'WebDesktopChrome');
  const link = new URL(status.detailsUrl);
  assert.equal(link.origin, 'https://app.testrigor.com');
  assert.ok(
    link.pathname.split('/').includes(suite),
    'Token/suite identity mismatch',
  );
}

export function verifyInventory(data, expected) {
  assert.equal(data.last, true, 'Uninspected inventory pages');
  assert.equal(data.totalElements, data.content.length);
  const names = data.content.map((item) => item.description ?? item.name);
  assert.equal(new Set(names).size, names.length, 'Duplicate saved case names');
  assert.ok(
    names.every((name) => expected.includes(name)),
    'Unrelated saved cases',
  );
}

export function verifyDispatch(body, manifest) {
  assert.equal(body.url, manifest.target);
  assert.ok(
    !body.explicitMutations && !body.isAutoCreateAIBasedRulesEnabled,
    'Replacement or AI generation prohibited',
  );
  assert.deepEqual(body.labels, [manifest.label]);
  assert.deepEqual(body.branch, manifest.branch);
  const ordered = (values) =>
    [...values].sort((a, b) =>
      (a.description ?? a.name).localeCompare(b.description ?? b.name),
    );
  assert.deepEqual(ordered(body.baselineMutations), ordered(manifest.cases));
  assert.deepEqual(ordered(body.ruleMutations), ordered(manifest.rules));
  assert.deepEqual(body.storedValues, manifest.variables);
  assert.deepEqual(Object.keys(body.settings), ['httpProxyString']);
  assert.match(body.settings.httpProxyString, /^tunnel\.testrigor\.com:\d+$/u);
}

export function verifyReport(xml, suite, task, target) {
  assert.ok(
    xml.includes(`name="testSuiteId" value="${suite}"`),
    'Stale/wrong suite report',
  );
  assert.ok(
    xml.includes(`name="taskId" value="${task}"`),
    'Stale/wrong run report',
  );
  assert.ok(
    xml.includes(`name="siteUrl" value="${target}"`),
    'Wrong report target',
  );
  assert.equal(
    (xml.match(/<testcase\s/gu) ?? []).length,
    5,
    'Expected exactly five cases',
  );
  assert.doesNotMatch(xml, /<(?:failure|error|skipped)(?:\s|\/|>)/u);
  const ids = [...xml.matchAll(/name="testCaseUuid" value="([^"]+)"/gu)].map(
    (match) => match[1],
  );
  assert.equal(ids.length, 5);
  assert.equal(new Set(ids).size, 5, 'Duplicate report cases');
  return ids;
}

export function verifyRemote(
  metadata,
  page,
  suite,
  task,
  target,
  expected,
  ids,
) {
  assert.equal(metadata.id, task);
  assert.equal(metadata.applicationId, suite);
  assert.equal(metadata.url, target);
  assert.equal(metadata.status, 'Finished');
  assert.equal(page.last, true);
  assert.equal(page.totalElements, 5);
  assert.equal(page.content.length, 5);
  assert.deepEqual(
    page.content.map((item) => item.name).sort(),
    [...expected].sort(),
  );
  assert.deepEqual(
    page.content.map((item) => item.testCaseUuid).sort(),
    [...ids].sort(),
  );
  const flowIds = [];
  for (const item of page.content) {
    assert.equal(item.status, 'Passed');
    assert.equal(item.executions.length, 1);
    assert.equal(item.executions[0].status, 'Passed');
    assert.ok(item.executions[0].uuid);
    flowIds.push(item.executions[0].uuid);
  }
  assert.equal(new Set(flowIds).size, 5);
}

export function redact(text, token) {
  return text
    .replaceAll(token || '\u0000', '[REDACTED]')
    .replace(/API - IP Origin:[^\r\n<]*/gu, 'API - IP Origin: [redacted]')
    .replace(
      /https:\/\/[^\s"<>]+[?][^\s"<>]*X-Amz-[^\s"<>]*/giu,
      '[signed URL omitted]',
    );
}
