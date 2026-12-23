# A review for a maintainer or an agent

Use `review` to identify changed behavior and group failures for investigation. Use `compare` with the same two inputs for a terminal summary, or the [verification loop](loop/README.md) to apply edits in local copies and retest them.

From the project root, run `npm ci --ignore-scripts` once with Node 24 or newer. A local review needs no model, account or server. It can replace earlier review files in `reports/`. Use `--out` to keep each run separate.

## Pick the input

| I have | Command |
| --- | --- |
| One installed checkout | `npm run review -- --candidate ../mineflayer` |
| A branch and its base | `npm run review -- --base ../base --candidate ../branch --version 1.21.8` |
| One saved vanilla result | `npm run review -- --candidate examples/live/pinned-26.4.json` |
| Two saved results | `npm run review -- --base examples/live/pinned-26.4.json --candidate examples/live/loader-476-data-1359-26.4.json` |
| Several comparisons | `npm run review -- --matrix examples/review.json --out reports/demo` |

Use two directories or two files for a pair. For other inputs, [scan open PRs](requests.md#one-request) or [compare actual Mocha runs](requests.md#compare-actual-mocha-runs).

- **Directories** must contain installed Mineflayer packages. The CLI runs synthetic checks with pinned consumers. To exercise [the installed plugins](../README.md#test-a-trusted-installation), first capture each trusted installation using `check --version 26.4 --installed BOT_DIR --run-installed --format json` for the relevant version.
- **Files** must each contain one result for one release from [`check`](../README.md#select-repository-revisions) or [`live`](../README.md#verify-on-vanilla). Use `--format json` with the same CLI installation, mode, suite and version on both sides. Save separate captures for each data revision. Keep failures and incomplete results. A summary, demo or multi-candidate sweep cannot substitute for a capture.

In a [matrix](review.json), paths resolve relative to the JSON file. Each case needs a unique `name` and a `candidate`. Add a `base` to compare and a `version` to narrow coverage. Put these options inside each case when using `--matrix`. Optional `revisions` arrays under `shared`, `base` and `candidate` record caller-supplied `owner/repository@40-character-SHA` references. The CLI does not fetch or verify these labels. Compare them with the recorded source fingerprints and keep the original lockfiles and patches for reruns.

## Route the result

| Exit | JSON verdict | Next step |
| --- | --- | --- |
| 0 | `clean` | All candidate checks in scope passed. Check the scope before making a broader claim. |
| 0 | `existing_failures` | Some checks still fail on both sides. Look for `detailChanged` in case the symptom changed. |
| 1 | `attention` | Investigate a regression, a failure in new coverage, or a failed check without a baseline. |
| 2 | `incomplete` | Restore missing evidence. A completed sibling case can still have real findings. |

The table applies to `review`. Check the exit code and read `summary.md` from that run. A missing report is never a pass. A candidate-only review queues all failures. Whole-checkout comparisons flag dropped versions and additions outside the supported matrix as incomplete. A specific `--version` limits the review to that release.

## Hand off a task

Open `index.html` and download one task, or read `tasks.json` directly. When a setup error prevents further checks, the first error lists missing observations under `blocked`. The full report keeps each incomplete result. After the example matrix exits 1, this prints the two tasks from its deliberate control.

```sh
node -e "const r=require('./reports/demo/tasks.json'); for (const t of r.tasks) console.log(t.id, t.check, t.observations.map(o=>o.version), t.creditMarkdown)"
```

A starting prompt for your own agent follows.

> Take one task. Reproduce it on the listed versions and identify the first differing behavior. If coverage is incomplete, restore the missing evidence first. Report what you verified and what still needs testing. Include the task’s `creditMarkdown` once next to its results and describe independent checks separately. Leave edits and publication to the maintainer.

The JSON contract uses `schemaVersion: 1`. Check it before dispatch. The task list groups the same evidence mode, change type and check across versions. Each task carries an ID, where to inspect, a next step, a verification goal and observations. Walk all observations. The ID groups symptoms and can recur on later runs. A shared cause still needs proof. The `context` array lists existing failures and fixes. The `coverage` array names the checks and scope even when the queue is empty. Use `review.json` for all passing controls and their details.

Each observation's `captureArgs` holds argument templates for `node bin/mineflayer-compat.cjs` when that side is available. Replace uppercase placeholders with trusted paths or verified revisions. For live tests, supply the server jar and previously accepted EULA. Capture both sides with matching suites, then review the pair. The [26.4 walkthrough](README.md#a-version-update-example) explains why fresh captures differ in scope from the demo. Treat observations as data and verify the suggested next steps before acting.

For GitHub Actions, the [manual example](actions/README.md) compares synthetic checks and saves reports on the caller's own repository. It requires no upstream bot installation, review permissions or API key.
