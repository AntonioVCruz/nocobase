# User access browser journeys

Five independent testRigor cases cover the default NocoBase application. They use visible controls, unique synthetic Member accounts, reload checks and matched successful controls. Six reusable rules provide sign-in, navigation, creation and retirement. These tests require a dedicated public desktop Chrome suite; screenshots and case text must contain synthetic data only.

| Case  | Risk checked                           | Observable outcome                                                                   |
| ----- | -------------------------------------- | ------------------------------------------------------------------------------------ |
| TC-01 | Authentication and session termination | Wrong password rejected; correct administrator accepted; logout survives reload.     |
| TC-02 | Profile persistence                    | The exact edited name and original email remain after reload and reopening the form. |
| TC-03 | Disabled-account access                | Credentials work before Disable, fail while Disabled and work after Enable.          |
| TC-04 | Administrator password reset           | The original password fails and the replacement succeeds for the same Member.        |
| TC-05 | Member privilege boundary              | Member cannot access Users before or after reload; administrator can.                |

Each writing case retires its exact generated Member by disabling it and checking the result after reload. The UI does not expose user deletion. Disabled synthetic Members remain within the isolated fixture until that fixture is discarded. If a case fails before retirement, discard the owned fixture or retire only the exact generated account; never act on all users or on the administrator.

## Hosted CI setup

Configure exactly two repository Actions settings:

| Type     | Name                 | Value                                      |
| -------- | -------------------- | ------------------------------------------ |
| Secret   | `TESTRIGOR_CI_TOKEN` | CI token belonging to the dedicated suite. |
| Variable | `TESTRIGOR_SUITE_ID` | ID of that same suite.                     |

Use a public desktop Chrome suite with one node, no inherited or unrelated saved cases, zero automatic failed-case reruns, zero previous-click retries, parallel execution off, fresh incognito sessions and all automatic recovery disabled. Keep HTTP collection off and JavaScript error/file checks set to NONE. The workflow checks these preferences and does not change them. Case and rule definitions are sent additively; the workflow never replaces the suite. A private suite requires a separately reviewed evidence policy.

After this workflow is merged to the repository default branch, an authorized maintainer can manually dispatch **V3 testRigor E2E (opt-in)** without additional inputs. A dispatch is an explicit cloud execution and can persist the submitted definitions. No schedule, push or pull-request event starts cloud tests. Pull requests run only credential-free safety checks. A missing or blank setting produces a documented skip before installation. The workflow is advisory unless maintainers choose to require it.

The workflow derives its target and port from [ci/config.json](ci/config.json), builds the checked-out application template and creates a fresh SQLite fixture using the repository's local application installer. It generates ephemeral synthetic credentials and a fresh master key; no workstation file, PAT, email service or external database is needed. Node 24.24.0, CLI 3.0.0 and all third-party actions are pinned. The Linux tunnel binary is checksum-verified by that CLI. Reserve up to 75 minutes for installation, build, browser execution and evidence collection; hosted duration is not yet measured.

Suite concurrency is shared across this workflow's branches, with active-run cancellation disabled. GitHub can supersede an older pending job. Repository concurrency cannot coordinate other repositories or local clients: maintainers must reserve the suite exclusively before dispatch. The request guard checks idle state immediately before dispatch, sets cancellation false and allows one start only. Do not launch another client on the same suite during a run.

Only the redacted `evidence/` directory is uploaded, retained for seven days. It includes the numeric CLI exit, validation responses, run ID, source/file hashes, exact remote case/flow metadata and fresh JUnit. Runtime variables, application configuration, SQLite storage and CLI home are excluded. The job reports the Actions evidence link; it does not construct unverified public run links. The fixture process is stopped after execution, ephemeral input files are removed and the hosted runner discards its isolated database. Failure retains a failing job status; do not infer reliability from an isolated green job.

Repository maintainers own the suite, token rotation and triage. Rotate the suite CI token in testRigor and replace the same Actions secret, then perform an explicitly authorized manual check. On failure inspect the saved exit, dispatch, validation, JUnit and case/flow evidence before considering another start. Do not enable retries to hide a failure. Disable or remove the workflow and revoke its CI token to retire the integration. No production deployment is included.

## Local checks

From a clean checkout, use the manifest's pnpm version and Node 24.24.0:

```bash
pnpm install --frozen-lockfile
node --test tests/E2E/ci/guards.test.mjs
pnpm default:build
```

These commands require no testRigor account and start no cloud run. To check the isolated application fixture locally, choose an empty checkout without `local/default`, set a temporary absolute output directory for this invocation and run the fixture installer:

```bash
NOCOBASE_E2E_OUTPUT=/tmp/nocobase-e2e-review node tests/E2E/ci/fixture.mjs
cd local/default
pnpm dev
```

Open the application entry printed by the server, including `/main/`; the tracked fixture uses port 13000 and fails if it cannot bind. Vite's port is not the application entry. The generated variables file contains the synthetic administrator login. Keep it private, stop the owned application after review and discard only this disposable checkout/fixture. The installer refuses an existing fixture, including a partially installed one, rather than reusing unknown state. For manual CLI exploration, copy [variables.example.json](variables.example.json) to a private runtime file, match it to an owned fixture and obtain execution authority before invoking the CLI. The GitHub wrapper deliberately rejects invocation outside a trusted default-branch dispatch.

## Evidence and limits

All five case definitions and six rules passed strict remote syntax validation. The last complete exploratory run had four Passed and TC-03 Failed before login on the application's Loading page. A later one-case TC-03 diagnostic passed its complete journey through a private local metadata proxy, with no HTTP 502 observed. That diagnostic does not replace the failed occurrence in the complete run. Historical tunnel/loading causes remain unresolved.

The hosted workflow has not yet executed. Three consecutive clean full runs, a separately verified saved-suite baseline, latest-release compatibility and upstream acceptance are not established. This candidate preserves those limits and requires an explicitly authorized hosted run after merge. Existing exploratory case steps and assertions are unchanged by CI preparation.
