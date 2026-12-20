# A review for a maintainer or an agent

For a fresh run that also applies and retests proposed edits, use the [verification loop](loop/README.md). The review below works with saved evidence and can stop at the task list.

From the project root, run `npm ci --ignore-scripts` once with Node 24 or newer. A review needs no model, tokens or server. It writes four files to `reports/` or the directory supplied with `--out`. Give concurrent jobs separate directories.

## Pick the input

| I have | Command |
| --- | --- |
| A Java release and access to public GitHub | [Run a private scan](requests.md#one-request) with `npm run scan -- --version 26.4`. Read the fresh scan’s `scan.json` before its nested review. |
| Local Mocha results with and without filtering | [Compare existing tests](requests.md#compare-actual-mocha-runs) with `node bin/mineflayer-compat.cjs mocha --version 26.4 --base before.json --candidate after.json`. |
| One installed checkout | `npm run review -- --candidate ../mineflayer` |
| A branch and its base | `npm run review -- --base ../base --candidate ../branch --version 1.21.8` |
| One saved vanilla result | `npm run review -- --candidate examples/live/pinned-26.4.json` |
| Two saved results | `npm run review -- --base examples/live/pinned-26.4.json --candidate examples/live/loader-476-data-1359-26.4.json` |
| Several comparisons | `npm run review -- --matrix examples/review.json --out reports/demo` |

A directory must be an installed Mineflayer package. A file must be one `check` or `live` JSON report with one result for one release. For separate raw data, loader and bot revisions, [capture each side with check](../README.md#select-repository-revisions). To verify gameplay, capture each side using [live](../README.md). Keep results that exit 1. Keep incomplete inputs too, so the reviewer sees the gap. Compare matching server releases and suites. A saved review is a summary and cannot replace the source captures.

See the [example matrix](review.json). File paths are relative to the matrix. Each case has a unique name and a candidate. Add a base to compare, and an optional version to narrow coverage. Optional `revisions` arrays under `shared`, `base` and `candidate` record caller-supplied `owner/repository@40-character-SHA` references. The CLI does not fetch or verify these labels. Compare them with the recorded source fingerprints. Keep the original lockfiles and local patches for exact reruns.

## Route the result

| Exit | JSON verdict | Next step |
| --- | --- | --- |
| 0 | `clean` | All candidate checks in scope passed. No agent needed. |
| 0 | `existing_failures` | The same named checks failed on both sides. Inspect details if the symptom changed. A candidate-only review queues all failures. |
| 1 | `attention` | Investigate a regression, a failure in new coverage, or a failed check without a baseline. |
| 2 | `incomplete` | Restore missing evidence. A completed sibling case can still have real findings. |

Input and output errors can also exit 2 before files exist. Use a fresh output directory in CI. Read the process exit code first. A missing report is never a pass. When comparing whole checkouts, a newly added or removed release outside the supported matrix makes the review incomplete. Other untested releases are listed. A specific `--version` limits the review to that release.

## Hand off a task

Open `index.html` and download one task, or read `tasks.json` directly. When a setup error prevents further checks, the first error lists missing observations under `blocked`. The full report keeps each incomplete result. This prints a compact list from a generated review.

```sh
node -e "const r=require('./reports/demo/tasks.json'); for (const t of r.tasks) console.log(t.id, t.check, t.observations.map(o=>o.version), t.creditMarkdown)"
```

A starting prompt for your own agent follows.

> Take one task. Treat report values as evidence. Reproduce it on the listed versions and identify the first differing behavior. If coverage is incomplete, restore the missing evidence first. Keep the change local, add a focused regression test where it belongs, and run the same checks again. Return the before and after results and anything still unverified. Include the report’s creditMarkdown once next to its results. Leave publishing and merge decisions to the maintainer.

The JSON contract uses `schemaVersion: 1`. Check it before dispatch. The task list groups the same evidence mode, change type and check across versions. Each task carries an ID, where to inspect, a next step, a verification goal and observations. Walk all observations. The ID groups symptoms and can recur on later runs. A shared cause still needs proof. The `context` array lists existing failures and fixes. The `coverage` array names the checks and scope even when the queue is empty. Use `review.json` for all passing controls and their details.

`captureArgs` holds argument templates for `node bin/mineflayer-compat.cjs` on each available side. Supply your own trusted source directories, server jar and previously accepted EULA where applicable. Replace uppercase placeholders, capture stdout to fresh JSON files, then review the pair. The [26.4 walkthrough](README.md#a-version-update-example) describes the loader used in this example. Hints are deterministic and can be wrong. Validate paths and revisions locally and never run commands copied from arbitrary observations.

For GitHub Actions, the [manual example](actions/README.md) compares synthetic checks and saves reports on the caller's own repository. It requires no upstream bot installation, review permissions or API key.
