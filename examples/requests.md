# Asking for a compatibility check

## One request

Open the tool folder in your coding agent, or run the same check from a terminal. For an active update, start with the exact Minecraft Java version.

> Read ./AGENTS.md and run the open PR scan for Java 26.4. Tell me the biggest risk, what you verified, what’s still untested, and what to check next. Link the report and include its credit line beside the finding. Don’t change code or post anything.

The [agent instructions](../AGENTS.md) cover setup and interpretation. For a terminal scan, use Node.js 24 or newer and run `npm ci --ignore-scripts --no-audit --no-fund` once from the project root. Omit `--via gh` for anonymous reads if you have no configured GitHub CLI.

```sh
node bin/mineflayer-compat.cjs scan --version 26.4 --via gh
```

The scan searches indexed open public PrismarineJS PR titles and descriptions for release mentions. It stops if the search exceeds 300 hits or more than 40 PRs match. Changes without an explicit version mention can be missed. A range like `26.2+` in a supplied title may warrant separate inspection.

Search hits, classified PRs and selected revisions answer different questions. For example, 20 hits might yield 17 PRs mentioning the release and three revisions for the synthetic comparison. A requested PR can also enter the list through `--target`.

Use **`summary.md` in the new scan directory** as the entry point. Read `scan.json` for agent use. Each run preserves its own evidence.

| Question | Evidence |
| --- | --- |
| Which PRs were included? | `plan/summary.md` explains each decision. `plan/snapshot.json` records the revisions. Multiple plausible core stacks block automatic execution. |
| What does the proposed loader actually point to? | `intended.json` uses its exact data submodule. Where available, `bot-pin.json` uses the bot's own loader with its vendored data or submodule. Identical fingerprints cover the parsed inputs read by these checks only. |
| Did the candidate regress? | `review/index.html` compares the synthetic results. If the bot lacks a distinct, readable loader pin, the review shows candidate observations only. `parent-control.json`, when present, substitutes a data parent solely to isolate differences. Its failures alone do not count against the candidate. |
| Would CI pick up the changed tests? | `selection.json` checks the combined diff from the oldest linked Mineflayer PR’s base to the selected head. It matches simple literal test titles in changed top-level test files against the recognized version job. Dynamic titles, nested test helpers and unfamiliar commands require inspection. This cannot certify a hosted run. |

For one PR, use `--target` to keep discovery enabled. The requested PR counts toward the limit of 40. Replace the example URL and version together. An older merged PR may require an [explicit list](#classify-a-list) or [saved captures](#replay-the-example-offline).

```sh
node bin/mineflayer-compat.cjs scan --version 26.4 --target https://github.com/PrismarineJS/mineflayer/pull/4263 --via gh --job-logs
```

Start at `target` in `scan.json`. Its `chain` follows exact base and head matches. If the target is a selected revision, `target.run` points to `intended`. For a verified Mineflayer ancestor, `requested.json` tests its revision with the proposed loader and data, and `requested-selection.json` checks its own diff. A requested loader uses its own data pin. The direct data parent remains a diagnostic control. Companion PRs receive metadata review only.

`--job-logs` requires `--via gh` and reads up to 40 public failed job logs. Inspect `review.jobFailures` in `release.json` for each group’s source, job links, additional exceptions and ungrouped jobs. Timeout counts for a file and duration alone cannot identify a test. A shared error can coexist with other failures.

The scan uses pinned consumers, reviewed loader modules and recognized listener excerpts. It does not install a PR, run its tests, start a server or write to GitHub.

| Scan exit | Meaning |
| --- | --- |
| 0 | No findings in the completed synthetic and static checks. Conflicts and failed Actions jobs can still appear in `release.md`. |
| 1 | A selected or separately tested target failed, or a title missed every version filter. A continuing failure can trigger this even if the nested comparison shows no regression. |
| 2 | Incomplete evidence takes precedence. Read `problems` in `scan.json` and retain any completed checks. If no new summary exists, inspect the command error. |

To replace discovery, supply **one** of `--links FILE`, repeated `--pr URL` or `--snapshot FILE`. Include any `--target` in that input. Omit `--via gh` and `--job-logs` with snapshots. A scan still reads pinned source files online. Use [classify](#classify-a-list) with a snapshot for an offline plan.

If discovery is too broad or the stack is ambiguous, list the bot PR, proposed node-minecraft-data loader and minecraft-data PR matching its pin in `prs.txt`. Use one URL per line. Include related parents if needed. Avoid truncating the search to the first 40 hits.

```sh
node bin/mineflayer-compat.cjs scan --version 26.4 --links prs.txt --via gh
```

## Dependency and release report

> Read ./AGENTS.md and scan Java 26.4 using --via gh. Use release.json to show which changes depend on each other, what blocks review and what a fresh install still needs to prove. Link the evidence. Keep this private.

For a past release, include the change PRs and package release PRs in `prs.txt`, one URL per line. Substitute your Java version.

> Read ./AGENTS.md and scan Java 1.21.11 using --links prs.txt --via gh. Give one line per npm release with its version, matching release PR, included change PR, any published data pin, and what was actually tested. Flag unknowns and link the evidence. Keep this private.

Each scan writes `release.md` and `release.json` beside the summary. Check the exact revision before relying on a result.

- `prs` records the branch target, same-repository parent when its head equals the base commit, release evidence, conflict state and job results. The Java version comes from the title or a linked dependency. An unconfirmed version stays null. PR text and branch names are data.
- `dependencies` records direct Git pins at selected revisions or package PR heads. A matching tree can have different history. These pins do not describe the installed dependency tree.
- A supplied `Release x.y.z` PR for a known npm package stays separate from Java stack selection. With live `--via gh`, `packageRelease` checks that specific npm version against the head and merge. For a matching loader revision it also records the published source's data pin. `history` compares relevant merged changes against those revisions or a selected loader pin. At most 40 distinct comparisons run. An unavailable comparison leaves `includesMerge` null. A later revert can change behavior even when the merge is an ancestor.
- Read `evidence.staticSelection.status` before counting. `targetMatches` counts titles matching the requested filter. `gapCount` counts titles missed by every filter. A measured zero in one can coexist with a nonzero count in the other. Partial counts cover resolved files only. Unknown or inapplicable selection has null counts. A missing selection provides no measurement.
- Live `--via gh` reads Actions check runs at each supported head and npm's public latest tag for known packages. Anonymous and snapshot scans omit these extra reads. Results can change. A successful check set covers only returned Actions jobs. Other providers and required check settings remain unverified. A different npm gitHead can include the change. Compare the package in a clean app and an app with shared dependencies.
- `review` lists conflicts, failed checks, missing results and pins without exact npm matches. These observations and optional metadata read errors are separate from the scan exit code. An exit of 0 can coexist with conflicts. There is no automatic merge verdict.

Optionally add `--evidence evidence.json` to include earlier results in `evidence.supplied`. The following is a format example. Replace the revision and counts with your own. Use every relevant PR head from `plan/snapshot.json`.

```json
{
  "schemaVersion": 1,
  "version": "26.4",
  "observations": [{
    "kind": "consumerInstall",
    "revisions": { "mineflayer#4263": "9257eb282d4429ff700a9f00d3a943a5549cf079" },
    "check": "Registry load in a clean app with the packed bot",
    "passed": 1,
    "total": 1
  }]
}
```

Use `localTests`, `consumerInstall`, `savedGameplay`, `liveGameplay` or `ciLog`. For a log, supply a single PR and a `job` URL of the form `https://github.com/PrismarineJS/REPO/actions/runs/RUN/job/JOB`. Keep labels short and free of private information. A missing PR, mismatched full head, wrong Java version or invalid observation rejects the entire attachment and makes the scan incomplete. These are supplied observations. They never override hosted outcomes. The CLI only fetches logs with `--job-logs` and never reruns supplied tests.

`review.failed` lists open, in-scope PRs with failing Actions checks. Partial metadata can preserve a known failure while leaving other jobs unknown. `review.failedWithoutLog` covers even excluded branches. It lists failing PRs for which **no failed job** has a matched hosted error or supplied log observation at that head. Check `review.jobFailures` for the remaining gaps within each PR. `listedAtHead` confirms only that the job URL appears in the metadata. Check the contents before attributing a cause.

## Copy one request

Start in the folder containing `AGENTS.md`. Say whether your list is a starting point or a strict boundary. Each answer using results should include the report’s `creditMarkdown` once beside the observation. Link shareable evidence and keep independent tests and unverified explanations separate.

**I have one PR.** This is the most useful starting point when you know which update you want to ship.

> Read ./AGENTS.md. Can I use https://github.com/PrismarineJS/mineflayer/pull/4263 with the proposed Java 26.4 data update without breaking inventory clicks? Find the relevant PRs, compare with what the bot pins, and tell me which combination passed and what's still untested. Report only.

**I only know the version.**

> Read ./AGENTS.md. What could block Mineflayer on Java 26.4? Find the related PrismarineJS PRs, group them by what they affect, and check what you can. Start with login, movement and inventory. Give me the biggest risk first and flag anything that needs a real server. Report only.

**I have a messy list.** Paste the links in any order after the request. Leave the sorting to the agent.

> Read ./AGENTS.md. Which of these changes belong together for Java 26.4 inventory? Check what the bot pins, separate stacked PRs from alternatives, and compare the intended combination against that baseline. Tell me which links you tested, which you only inspected and which you left out. Report only.
>
> https://github.com/PrismarineJS/minecraft-data/pull/1358  
> https://github.com/PrismarineJS/mineflayer/pull/4263  
> https://github.com/PrismarineJS/minecraft-data-generator/pull/100  
> https://github.com/PrismarineJS/node-minecraft-data/pull/476  
> https://github.com/PrismarineJS/node-minecraft-protocol/pull/1561  
> https://github.com/PrismarineJS/minecraft-data/pull/1359  
> https://github.com/PrismarineJS/prismarine-viewer/pull/526

**I have two captures or installed checkouts.** Give the known baseline first. Two installed directories run synthetic checks. Two saved files replay observations.

> Read ./AGENTS.md. Compare current.json with proposed.json for Java 26.4. Which checks regressed, which improved, and what should I check next? Report only.

**I want to check movement speed on vanilla.** Supply two trusted local installations, the matching server jar and a file recording your existing EULA acceptance.

> Read ./AGENTS.md. Run live --speed-only on Java 1.20.4 with ./before and ./after, using ./server.jar and ./eula.txt. Save both JSON reports and compare them. Did both bots join? Did the server and the bot agree on walking, Speed V and sprint? Keep it local and report only.

**I want a patch after reviewing the results.**

> Take just the main-hand regression. Reproduce it in an isolated job using the trusted local plan I supplied. Prepare a focused fix, rerun the entire plan and show me the diff, before and after results, and any remaining failures. Include the report’s credit line. Keep it private.

A trusted plan and runnable inputs are needed for fresh verification. Saved JSON alone supports analysis. [How to run the local loop](loop/README.md)

## Classify a list

Classification needs only Node.js 24 or newer. From this tool’s root, save 1–40 distinct public PrismarineJS pull request URLs in `prs.txt`, one per line. You can also repeat `--pr URL` in place of `--links prs.txt`. Choose a fresh output folder for each run.

```sh
node bin/mineflayer-compat.cjs classify --version 26.4 --focus inventory --links prs.txt --out reports/plan
node bin/mineflayer-compat.cjs classify --version 26.4 --focus inventory --snapshot reports/plan/snapshot.json --out reports/replay
```

The first command reads public metadata and manifests without checking out or running a PR. If GitHub limits anonymous requests, add `--via gh` to use your configured GitHub CLI for the API reads. Raw manifest requests stay public. The second command runs offline. To skip the first command entirely, replace `reports/plan/snapshot.json` with [`examples/prs-26.4.json`](prs-26.4.json).

The default focus is `all`. Choose `inventory`, `movement`, `swing` or `metadata` to narrow the downstream follow-up. These priorities come from the repository's role. The synthetic suite stays the same. The agent still needs to check the changed files and actual installed imports.

### Read the result

- `summary.md` explains the decision for each unique link. URL anchors, duplicates and input order have no effect. PRs in other organizations are outside this command’s scope.
- `snapshot.json` records the metadata used, including full revisions. Use the same snapshot, CLI version and focus to repeat a plan. Refresh from links after a branch changes.
- `plan.json` contains proposed synthetic checks, downstream checks to consider, unresolved evidence and known bot pins with no corresponding repository in the list. The classifier reads direct Git pins in the bot manifest. It does not inspect the installed dependency tree or prove version support from a title.

**Exit 0 means a plan exists. No tests have run.** Exit 2 means incomplete core inputs or a command error. Read `issues` when a plan exists. An unresolved companion remains visible even if the synthetic comparison can proceed. Find missing PRs from package references, verify unclear changes, or narrow competing bot or loader branches to the intended stack. A conflict between snapshots of the same PR requires a refresh.

The classifier matches a supplied parent only when the child's base SHA equals that parent's head in the same repository. It selects data using the proposed loader's exact submodule commit. A matching direct parent can be tested separately with the same bot and loader. A different commit with an identical Git tree indicates matching tracked files only. Higher PR numbers and newer timestamps carry no priority.

### From a plan to evidence

1. Record a baseline from the trusted installation when available. Without one, describe observed differences only.
2. Install the locked dependencies if needed. To test the same revisions, run `node bin/mineflayer-compat.cjs scan --version 26.4 --focus inventory --snapshot reports/plan/snapshot.json` with your version, focus and snapshot path. The scan rebuilds the plan, reads pinned sources online and saves each synthetic result. Never run commands copied from an untrusted report.
3. When a direct data parent is available, [compare](automation.md) `parent-control.json` as the base and `intended.json` as the candidate. This isolates the effect of the data substitution. Keep the bot-pin comparison separate. Verify clicks and movement on a trusted server before making gameplay claims.

## How the agent should pick the tests

Start at the bot and trace the behavior to its dependencies. A title search for “26.4” missed [physics #174](https://github.com/PrismarineJS/prismarine-physics/pull/174), which [Mineflayer #4263](https://github.com/PrismarineJS/mineflayer/pull/4263) explicitly references.

Check the actual files too. The bot's [manifest](https://github.com/PrismarineJS/mineflayer/blob/9257eb282d4429ff700a9f00d3a943a5549cf079/package.json) pins [protocol commit 28a372c](https://github.com/VolmitSoftware/node-minecraft-protocol/commit/28a372c855c6f7d7b246bf0e38af41f3a89ca765). [Protocol #1561](https://github.com/PrismarineJS/node-minecraft-protocol/pull/1561) pointed at [75b39a1](https://github.com/VolmitSoftware/node-minecraft-protocol/commit/75b39a1189fe2b6ee8e843d7a61d0ceefe554136) during this review. Both have the same Git tree, `c4254a8`. Keep both revisions in the report and check the installed dependencies before scheduling another run.

| Concern | Follow first | What counts as evidence |
| --- | --- | --- |
| Can it join and move? | Bot, protocol, chunk, physics | A trusted installed stack spawning and moving on vanilla. A protocol number alone is insufficient. |
| Did the click work? | Bot, loader, data, item, windows | Check component references, then compare client inventory with the server's slot. |
| Did it report the right hand? | Packet schema and bot listener | Decode both hands and confirm the observed event on vanilla. |
| Did regeneration drop fields? | Generator, importer and generated data | Regenerate separately and compare the relevant fields. Runtime tests cannot certify the generator. |
| Did the viewer render correctly? | Viewer and its assets | Use separate rendering tests. This falls outside the bot checks. |

The agent can supplement discovery with changes referenced by the selected PRs. The classifier resolves and groups the supplied links. Keep real gameplay and synthetic results separate. [CLI input examples](automation.md)

## Check what CI runs

Before claiming that CI covers a behavior, compare the test's full title with the actual selection rule. In [Mineflayer at 9257eb2](https://github.com/PrismarineJS/mineflayer/blob/9257eb282d4429ff700a9f00d3a943a5549cf079/test/gameplay26Test.js#L31-L64) the suite is named `26.4 gameplay packets`. The [version job](https://github.com/PrismarineJS/mineflayer/blob/9257eb282d4429ff700a9f00d3a943a5549cf079/.github/workflows/ci.yml#L83-L91) uses `26.4v` for that release. In a trusted local installation of the bot, compare these invocations.

```sh
npm run mocha_test -- test/gameplay26Test.js --retries 3 -g "26.4v"
npm run mocha_test -- test/gameplay26Test.js --retries 3
```

The filtered invocation selected zero tests from this file in the local reproduction. All 18 passed without the filter. Neither number describes the entire CI job. Test coverage also depends on the input. The original assertion injects a numeric off-hand event, leaving a mapped main-hand value untested.

When reporting a failure, compare the same filter and installed revisions on both sides. If a test is missing, skipped or excluded, mark that evidence as missing. Where no matched baseline exists, attribute the observation to the tested setup and leave the cause open.

### Compare actual Mocha runs

If you already have permission to run a trusted checkout, capture one test file with Mocha's JSON reporter. From the bot root, the commands below write the unfiltered and single-release results separately. Use a fresh folder for each revision and keep raw reports private. Each file can contain stack traces and local paths.

```sh
node node_modules/mocha/bin/mocha.js test/gameplay26Test.js --exit --retries 3 --reporter json --reporter-option output=all.json
node node_modules/mocha/bin/mocha.js test/gameplay26Test.js --exit --retries 3 --reporter json --reporter-option output=selected.json -g "26.4v"
node -e "const b = { version: '26.4', suite: 'test/gameplay26Test.js', tests: require('./all.json'), filtered: [{ grep: '26.4v', report: require('./selected.json') }] }; require('node:fs').writeFileSync('evidence.json',JSON.stringify(b),{flag:'wx'})"
```

Run each command separately so a failing test still leaves evidence. Record extra filters as more `{ grep, report }` entries, one per invocation. A single filter can only demonstrate its own selection. Use every filter from `selection.json` before drawing conclusions about the full matrix. Keep version, file, filters, dependencies and test inputs comparable. You can include a lowercase `testSha256` to flag a changed test file.

From the tool root, compare two bundles or omit `--base` for one observation.

```sh
node bin/mineflayer-compat.cjs mocha --version 26.4 --base ../before/evidence.json --candidate ../after/evidence.json
```

The CLI trusts the version and grep labels in your JSON. Use the same suite and set of filters on both sides. It compares full titles within each run. Missing evidence, duplicate titles, pending tests, failed hooks or passes after retry make the result incomplete (2). A final failure after retries remains a failure.

For complete evidence, a candidate title missed by all supplied filters, a regression or a failure without a baseline gives exit 1. A paired comparison can exit 0 while a failure continues. Passing-only duration data cannot establish which tests ran.

## Evaluate an independent review

Give a reviewer only the allowed inputs and the task. Keep the known behaviors with a separate assessor. After the review, use the [evaluation guide](../docs/discovery.md) to score confirmed findings and unresolved claims. The [historical model trials](../docs/model-evaluation.md) used guided questions and separate hands-on tasks.

## What a useful answer looks like

> In the [saved vanilla 26.4 runs](README.md#vanilla-264-demo-inputs), the bot’s pinned setup and loader #476 with its intended data #1359 both passed 13/13. Only the [deliberate swap to parent #1358](live/loader-476-parent-1358-26.4.json) failed. The client showed a potion in slot 9 while the server kept it in slot 0, and a main-hand swing appeared as off-hand. These captures cover one bot and protocol revision.
>
> Verified by [mineflayer-compat v1.2.0](https://github.com/VasilisDragon/mineflayer-compat/tree/v1.2.0) · saved vanilla results

If asked for a PR draft, follow the [credit and disclosure guidance](../AGENTS.md#drafting-a-pr-comment). Keep the draft private until the user authorizes posting.

[Data #1359](https://github.com/PrismarineJS/minecraft-data/pull/1359) builds on [#1358](https://github.com/PrismarineJS/minecraft-data/pull/1358). The [loader's submodule change](https://github.com/PrismarineJS/node-minecraft-data/pull/476/files) selects #1359. Trying the parent by itself is a diagnostic control. Applying both branches separately would count the parent twice.

### Replay the example offline

Use Node.js 24 or newer and run `npm ci --ignore-scripts --no-audit --no-fund` once in the CLI directory. The three saved `vanilla-v3` runs share the same [bot and protocol pins](README.md#vanilla-264-demo-inputs). Both overrides used loader `178cb46` regenerated with their respective data trees. The comparisons below need no server or GitHub access after installation. For a [fresh comparison](README.md#capture-a-fresh-comparison), recapture both sides with matching suites.

| Saved capture | Loader and data | Vanilla 26.4 |
| --- | --- | --- |
| [Bot as installed](live/pinned-26.4.json) | `e8c58c8` with bundled `a2dc0ae` | 13/13 |
| [Parent substituted](live/loader-476-parent-1358-26.4.json) | `178cb46` with #1358 `0ef6b67` | 11/13 |
| [Intended pair](live/loader-476-data-1359-26.4.json) | `178cb46` with #1359 `a2dc0ae` | 13/13 |

```sh
node bin/mineflayer-compat.cjs review --base examples/live/pinned-26.4.json --candidate examples/live/loader-476-parent-1358-26.4.json --out reports/generated
node bin/mineflayer-compat.cjs review --base examples/live/loader-476-parent-1358-26.4.json --candidate examples/live/loader-476-data-1359-26.4.json --out reports/corrected
```

Run the commands separately. The first review exits 1 with two regressions. The second exits 0 with two fixes. Open either output's `index.html` or read `tasks.json` and `review.json`. These results describe the saved revisions only.
