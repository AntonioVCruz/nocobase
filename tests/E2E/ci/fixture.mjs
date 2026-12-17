import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse, stringify } from 'yaml';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const config = JSON.parse(
  readFileSync(new URL('config.json', import.meta.url)),
);
const app = path.join(root, 'local/default');
const marker = path.join(app, '.testrigor-fixture.json');
const output = process.env.NOCOBASE_E2E_OUTPUT;
assert.ok(
  output && path.isAbsolute(output),
  'An absolute output directory is required',
);
const command = (args, cwd = root) => {
  const result = spawnSync('pnpm', args, {
    cwd,
    stdio: 'inherit',
    env: process.env,
  });
  assert.equal(result.status, 0, 'Fixture preparation failed');
};
assert.ok(
  !existsSync(app),
  'Refusing an existing local/default fixture or database',
);
command(['local:refresh', 'default']);
command(['exec', 'nocobase', 'config', 'init', '--dialect', 'sqlite'], app);
const password = () => `Synthetic_${randomBytes(18).toString('hex')}!`;
const variables = {
  adminIdentifier: 'owned-admin@example.test',
  adminPassword: password(),
  ownedPassword: password(),
  replacementPassword: password(),
  wrongPassword: password(),
};
mkdirSync(output, { recursive: true });
writeFileSync(path.join(output, 'variables.json'), JSON.stringify(variables), {
  flag: 'wx',
  mode: 0o600,
});
const settings = parse(readFileSync(path.join(app, 'config.yml'), 'utf8'));
settings.users = {
  initialAdmin: {
    username: 'owned_admin',
    email: variables.adminIdentifier,
    password: variables.adminPassword,
  },
};
settings.secrets = {
  keys: [{ version: 1, key: randomBytes(32).toString('hex') }],
};
settings.server = { host: '127.0.0.1', port: config.port };
writeFileSync(path.join(app, 'config.yml'), stringify(settings), {
  mode: 0o600,
});
writeFileSync(
  marker,
  JSON.stringify({
    owner: 'nocobase-testrigor',
    run: process.env.GITHUB_RUN_ID ?? 'local',
  }),
  { flag: 'wx' },
);
console.log(
  'Prepared a fresh isolated SQLite fixture with synthetic credentials.',
);
