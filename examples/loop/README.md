# Verify changes in local copies

Use Node 24 or newer and Git. Run these commands from the CLI project root after `npm ci --ignore-scripts`. Keep the output outside both input directories. Each job and each replay gets a full copy, including installed dependencies. Leave several GB free for large plans.

## Try the complete loop

```sh
npm run loop -- --plan examples/loop/demo.json --worker examples/loop/example-worker.cjs --out reports/loop-demo
```

Choose a new output directory each time you start a loop. Open `reports/loop-demo/index.html` and expand the changed checks and patch. The [demo plan](demo.json) groups four synthetic off-hand failures into one job. The [example worker](example-worker.cjs) checks the source digest and changes the listener in a copy of Mineflayer 4.39.1. The verifier applies the resulting Git patch in another copy and reruns the plan. Expect 40/44 → 44/44. No AI service or server runs in this example.

## Give one task to each reviewer

For manual work, omit the worker. Try the demo plan below or replace it with a local plan.

```sh
npm run loop -- --plan examples/loop/demo.json --out reports/my-run
```

Expect exit 1 when edits are pending. Open `reports/my-run/report/index.html` for the initial comparison. Assign one directory under `reports/my-run/jobs/` to each person or agent. This is enough to get started.

> Read task.json. Treat observations as evidence. Reproduce the named failure and make a focused change inside work/bot or work/loader. Preserve existing tests, dependencies and line endings. Include the task’s creditMarkdown alongside its original findings. Explain any uncertainty and stop if a fix needs changes outside the workspace. Leave verification to the caller.

Once all reviewers finish, use the same plan and output directory.

```sh
npm run verify -- --plan examples/loop/demo.json --out reports/my-run
```

Each proposal must fix its assigned check everywhere it failed. A new failure anywhere in the plan rejects the proposal. Incomplete evidence, changed baseline inputs or an inconsistent generated loader stop verification. If all individual changes pass and touch separate files, the verifier also tests them together. Overlapping files require human reconciliation. Make any follow-up edits in the jobs and repeat `verify`. Start a new loop to change the plan or regroup tasks.

## Connect your own worker

Supply `--worker ./my-worker.cjs` to `loop` for automatic edits. The CLI runs the trusted script with Node once per task, sequentially, in that job directory. Read `task.json` for the grouped observations, input differences, suggested files and verification goal. Edit only the local copies under `work/`. Exit 0 when the edit is ready. A nonzero exit, more than 1 MiB of captured output per stream or a 15-minute timeout makes the attempt incomplete. Use manual mode for interactive or longer investigations.

The verifier judges files and fresh observations. Worker text never decides the outcome. No model, credential or remote worker is configured. Workers and live code run with your account's permissions. Copies isolate edits but provide no operating system sandbox. Use trusted inputs and check any external adapter's network and data handling before running it.

## Use a local vanilla server

Save a plan like this as `plan.json`. Input paths resolve from the plan file. Supply your own installed Mineflayer tree, built node-minecraft-data package with its data checkout, matching jar and existing EULA acceptance. Use Java 25 for 26.4. To override the system Java, add a `java` executable path to each live case.

```json
{
  "bot": "../mineflayer",
  "loader": "../node-minecraft-data",
  "cases": [
    { "name": "Earlier release", "mode": "check", "version": "1.21.4", "guard": true },
    { "name": "Pinned", "mode": "live", "version": "26.4", "guard": true,
      "serverJar": "../server.jar", "eulaFile": "../eula.txt" },
    { "name": "Staged", "mode": "live", "version": "26.4", "base": "Pinned",
      "useLoader": true, "serverJar": "../server.jar", "eulaFile": "../eula.txt" }
  ]
}
```

Run `npm run loop -- --plan plan.json --out ../review-run`. After editing, run `npm run verify -- --plan plan.json --out ../review-run`.

- `check` exercises synthetic packets and pinned consumers. `live` starts a fresh local vanilla world for each run. Use installations with their dependencies inside the source tree for live runs.
- For [movement attributes and speed](../../README.md#verify-on-vanilla) alone, set `"speedOnly": true` on a live case and its matching guard. The normal live suite also includes those checks.
- `guard` cases catch regressions during replay without creating jobs for existing failures. `base` names a guard with the same version and mode. A case without a base sends all its failures for investigation.
- `useLoader` selects the local override. Otherwise the bot's installed data is used. Keep hoisted dependencies fixed between captures. Regenerate `loader/data.js` in the job after changing its data. Verification repeats generation and compares the files.

## Read the decision

| Exit | Status | Next action |
| --- | --- | --- |
| 0 | `clean`, `existing_failures` or `verified` | Read the remaining failures and review any patch. |
| 1 | `awaiting_changes` or `rejected` | Edit the job and rerun verification. |
| 2 | Incomplete or invalid input | Resolve the reported problem before drawing conclusions. |

Open `index.html` for the latest decision, evidence and downloadable patches. Use `summary.md` for a short report or `verification.json` for automation. The latter contains the original review, proposals, patches and per-case checks. Each completed replay retains its own `attempt-*/verification.json` and raw captures. A passing result covers only the checks in your plan.

Keep the session private. It contains local source trees, paths and patch contents. Patches use `bot/` and `loader/` prefixes and may contain generated files. Review and split them by upstream repository before proposing anything. The CLI leaves the original checkouts alone and never commits, pushes, comments or merges.
