# mineflayer-compat

Check how a Mineflayer change behaves with the loader, data and other packages it actually uses. A review can span several PrismarineJS repositories. The report shows the revisions checked, what changed for the bot and what still needs a test.

The code is free to use and adapt under the [MIT license](LICENSE). You can run one check, reuse part of it in your own tests or work entirely from the saved results. The CLI runs locally without an AI service. It never posts to GitHub.

## Where should I start?

**For a first look, download the source and open [docs/index.html](docs/index.html) locally.** It shows three saved vanilla Java 26.4 runs. No installation is required. Look for the setup where the client and server disagree about which slot holds the potion.

| I want to… | Start here | What to expect |
| --- | --- | --- |
| Replay the comparison offline | [Replay the saved comparison](#get-a-review-in-one-command) | After setup, the demo reads saved results. Exit code 1 is expected because one setup deliberately uses mismatched data. |
| Decide which PRs belong together | [Sort the example stack](#sort-a-stack-of-prs) | Node.js 24+ reads a local snapshot and proposes a plan. No dependencies to install. No tests run. |
| Review open PRs for a Java release | [Scan open pull requests](#scan-open-pull-requests) | Reads public GitHub data and runs synthetic checks. It skips the PRs’ own test suites. |
| Compare two local checkouts | [Review installed branches](#review-installed-branches) | Runs synthetic checks with pinned consumers. For actual gameplay, see [Verify on vanilla](#verify-on-vanilla). |

[Java 26.4 results](reports/26.4/README.md) · [Model results](#model-evaluation) · [Score a review](docs/discovery.md)

## What local checks caught

- **A gap in test selection.** [All 18 gameplay tests for 26.4](https://github.com/PrismarineJS/mineflayer/pull/4263#issuecomment-7858684749) passed unfiltered, but none of 29 workflow filters selected them locally. Adding a missing `v` to the suite title let all 18 run with `-g "26.4v"`. Static matching alone cannot tell you what ran on hosted CI.
- **A crash on join.** [On vanilla 1.20.4](https://github.com/PrismarineJS/mineflayer/pull/3950#issuecomment-7870522124), the movement speed attribute arrived as `prop.name`. With the same physics revision and a local `prop.key ?? prop.name` fallback, the bot joined and passed all seven speed checks.
- **An inventory mismatch after 20 passing server checks.** A separate [local split-stack check](#test-a-trusted-installation) caught a mixed installation of `prismarine-item`. Mineflayer loaded 1.19.0 while windows loaded 1.18.0. The third right-click left the cursor empty. Aligning both to 1.19.0 restored the expected stack.

## Get a review in one command

To reproduce the comparison, use Node.js 24+ from the project root. Run the install once. In Windows PowerShell use `npm.cmd` in place of `npm`.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run review:demo
```

Open **`reports/demo/index.html`**. Expect exit **1** because the matrix includes a deliberate failing control. No server starts.

| Mineflayer #4263 setup | Passed | What changed |
| --- | --- | --- |
| Its pinned loader and data | 13/13 | Baseline |
| Loader #476 and intended data #1359 | 13/13 | All tested behavior matched the baseline |
| Loader #476 with parent #1358 substituted | 11/13 | A main-hand swing appeared as off-hand. The client showed the potion in slot 9 while vanilla kept it in slot 0. |

[Inspect the inputs](examples/README.md#vanilla-264-demo-inputs). These saved `vanilla-v3` runs predate the speed checks. The [20-check integration results](reports/26.4/README.md) use different builds. Current full 26.4 runs report the 20 server checks and one local synthetic check separately.

## Scan open pull requests

For an active update, start with the Java version. Install dependencies as above. This command reads public GitHub data and runs synthetic checks. It does not install the PRs or run their tests.

```sh
node bin/mineflayer-compat.cjs scan --version 26.4
```

Read **`reports/scan-*/summary.md`** in the new directory. The scan searches open PR titles and descriptions, checks revision relationships and inspects test selection. A contribution without the version in its text can be missed. If discovery exceeds 40 matching PRs or the stack is ambiguous, use [a focused list](examples/requests.md#classify-a-list) containing the bot, loader and matching data.

| Question | What to use |
| --- | --- |
| How does one PR interact with the stack? | Add `--target PR_URL`. Discovery stays on. Check the requested and selected revisions separately. Companion PRs receive metadata review only. |
| Which PRs and dependency pins belong together? | Open `release.md` and `release.json`. Add `--via gh` with an existing GitHub CLI login for Actions and npm metadata. Supply package release PRs for [publication history](examples/requests.md#dependency-and-release-report). |
| Which jobs failed the same way? | Add `--via gh --job-logs` to group matching errors from available public logs. Jobs with no matching evidence remain unexplained. |
| Which tests did CI select? | `selection.json` describes static title matches. [Compare actual Mocha runs](examples/requests.md#compare-actual-mocha-runs) for observed local execution. Check hosted logs separately. |

`--links FILE`, repeated `--pr URL` or `--snapshot FILE` replace discovery. Include any requested PR in the supplied scope. A snapshot scan still fetches pinned sources. Omit `--via gh` and `--job-logs` with a snapshot. For a fully offline plan use `classify` below.

## Sort a stack of PRs

Try the [14-PR snapshot](examples/prs-26.4.json) with Node.js 24+. This command works offline before installing dependencies. Pick a fresh output directory.

```sh
node bin/mineflayer-compat.cjs classify --version 26.4 --focus inventory --snapshot examples/prs-26.4.json --out reports/plan
```

Read `reports/plan/summary.md`. The proposed loader selects data #1359. Its parent #1358 provides a diagnostic control. The plan identifies companion changes to inspect and dependencies that need separate verification. It runs no tests.

## Ask your coding agent

An agent with terminal access can use the [same commands](examples/requests.md#copy-one-request). Open the project folder containing [AGENTS.md](AGENTS.md). Your agent may send context to its model provider.

> Read ./AGENTS.md and scan the open PRs for Java 26.4. What changed, what evidence is missing and what should I check next? Link the report and include its credit line beside the finding. Keep it local. Don’t change code or post anything.

For a particular PR, include its URL. To stay offline, ask for the [saved comparison](examples/requests.md#replay-the-example-offline) instead.

## Model evaluation

Can someone use these reports to give a maintainer a correct answer? We tested report reading, command execution and short review replies in separate trials. These are the **guided factual scores** on the revised reports.

| Java release | Opus 4.8 | Opus 5.5 | GPT-5.6 Sol |
| --- | ---: | ---: | ---: |
| 26.4 with dependency and release evidence | 6/6 | 6/6 | 6/6 |
| 26.1 with installed versions | 13/18 | 18/18 | 16/18 |
| 1.21.11 with revised release summary | 16/18 | 18/18 | 16/18 |

Each 18-point result combines three related sets of six questions about one release. Opus 5.5 scored 18/18 on 1.21.11 but left the loader pin connection out of a separate short review. After a prompt explicitly asked for one line per package, all six follow-ups across the two report versions named both PR pairs and the pin.

In separate first-use trials, Sol 6, 6.1 and 6.2 completed open PR scans. Sol 5.6 replayed saved captures. Fable 5.1 and 5.2 and both Opus models read an existing scan. The tasks differed, and each condition generally had one attempt. [See the full results, earlier scores, failures and grading method](docs/model-evaluation.md).

**What if the checklist missed something?** The [independent discovery evaluation](docs/discovery.md) counts additional confirmed findings separately, even after a perfect score. A separate assessor checks the claims. The local `evaluate` command groups duplicate findings and keeps refuted and unresolved claims visible. The historical scores above measure answers to known questions. The [20/20 integration result](reports/26.4/README.md) counts server checks.

To inspect the scoring method without installing anything, use Node.js 24+ from this source tree. The example reviewer identified both known changes in two saved captures. The assessor confirmed no additional findings. This command scores the recorded decisions offline.

```sh
node bin/mineflayer-compat.cjs evaluate --baseline examples/discovery/baseline.json --review examples/discovery/review.json --decisions examples/discovery/decisions.json
```

## Verify a proposed fix

With dependencies installed and Git available, replay a known off-hand fix in fresh local copies.

```sh
npm run loop -- --plan examples/loop/demo.json --worker examples/loop/example-worker.cjs --out reports/loop-demo
```

Open **`reports/loop-demo/index.html`**. Four failures become one task. The worker edits a copy and the verifier replays the patch across four releases. Expect **40/44 → 44/44** synthetic checks. [Use your own worker or review changes by hand](examples/loop/README.md).

## Review installed branches

Run one of these commands with your own installed Mineflayer checkouts. Use a new `--out` directory for each review to keep previous reports.

```sh
npm run review -- --candidate ../mineflayer --out reports/one
npm run review -- --base ../mineflayer-base --candidate ../mineflayer --out reports/pair
```

Directory inputs run synthetic checks with the CLI's pinned consumers. Use [installed checks](#test-a-trusted-installation) to run the app's plugins or [live checks](#verify-on-vanilla) for gameplay.

| File in the output directory | What it contains |
| --- | --- |
| `index.html` | Offline results with downloadable tasks |
| `summary.md` | Verdict, totals and changed checks |
| `tasks.json` | Findings grouped by the behavior to investigate |
| `review.json` | Both observations, source inputs and the complete list of checks |

[Use a matrix](examples/automation.md) · [Optional GitHub Actions workflow](examples/actions/README.md)

## Why compare the whole installation?

A single bot can load different data through its registry, packet serializer and dependencies. The live report records [which data each package loaded](#check-which-data-each-package-loaded). To isolate the effect of changing only the data, keep loader #476 fixed and compare the substituted parent with its intended revision.

```sh
node bin/mineflayer-compat.cjs compare --base examples/live/loader-476-parent-1358-26.4.json --candidate examples/live/loader-476-data-1359-26.4.json --format markdown
```

Expect two fixes and eleven unchanged checks in this saved comparison. It says nothing about untested interactions.

## Run the synthetic examples

The full synthetic suite covers Java 1.21.4, 1.21.8, 1.21.11, 26.1 and 26.4. After installing dependencies, run these commands separately.

```sh
npm test
node bin/mineflayer-compat.cjs demo
node bin/mineflayer-compat.cjs demo --version 1.21.4
node bin/mineflayer-compat.cjs demo --version all
```

The demos run offline after installation. **Expect exit 1 with one mismatch per version.** The default demo checks 26.4. Use `--version all` to see all five examples together. The tests pass when the CLI identifies the expected differences.

- **26.4** uses synthetic packets and reviewed excerpts to compare the [#4263 listener](https://github.com/PrismarineJS/mineflayer/pull/4263) with numeric and [mapped hands](https://github.com/PrismarineJS/minecraft-data/pull/1358). The final row tries the listener change locally.
- **1.21.4, 1.21.8, 1.21.11 and 26.1** use installed Mineflayer 4.39.1 and minecraft-data 3.120.0. A synthetic off-hand swing with action 3 produces `entityEat`. The main-hand control produces `entitySwingArm`. Both events in that release take an entity with no hand argument.

## Check a Mineflayer checkout

Use the Mineflayer installation created by `npm ci` for this example, or replace its path with your own installed checkout.

```sh
node bin/mineflayer-compat.cjs check --installed ./node_modules/mineflayer --version 26.1
```

On the locked dependencies, expect one continuing off-hand mismatch on 26.1. This offline shortcut reads the local Mineflayer version list and swing listener, then checks its resolved minecraft-data loader and bundled data with the CLI's pinned consumers. It records the minecraft-protocol version for context without running that package. A pass here can miss an older copy of minecraft-data nested under the app's registry.

### Test a trusted installation

For a release or dependency change, point at the **Mineflayer package inside the installed app**. Use this option only when you trust the checkout and its dependencies. It executes local code in a worker with the same permissions as the CLI. It needs no server or Java.

```sh
node bin/mineflayer-compat.cjs check --version 26.4 --installed ../app/node_modules/mineflayer --run-installed --format json > installed.json
```

The `installed-v1` suite keeps the pinned checks and adds **Installed registry**. It resolves the app's registry from Mineflayer, checks the Java release and protocol, then initializes the installed blocks, entities and inventory plugins. The `Installed consumers` source shows the data and item versions visible to those packages. A plugin may reuse the bot's registry even when it can resolve an older copy. Use the actual check result to judge compatibility.

On 26.4, **Split-stack components** feeds a synthetic slot update to the inventory plugin. Three right clicks check that split stacks keep independent component patches and that the modified stack ends up on the cursor. If setup fails, the split is skipped. The report identifies the failing stage. Use `live` for actual server behavior.

For a comparison, capture both installations with `--run-installed` and compare their JSON files. Directory comparisons and PR scans keep their pinned checks. They never opt into running installed plugins.

For an optional CI report, add `--format markdown` and redirect stdout to a job summary. Choose a supported release that the checkout declares. Exit 1 identifies a mismatch worth comparing with the base branch. Exit 2 means the comparison is incomplete, for example when a listener or loader changes beyond the reviewed shapes.

## Compare two branches

Use two installed Mineflayer directories. The comparison runs locally and needs no Java or server jar.

```sh
node bin/mineflayer-compat.cjs compare --base ../mineflayer-base --candidate ../mineflayer --format markdown
node bin/mineflayer-compat.cjs compare --base ../mineflayer-base --candidate ../mineflayer --version 1.21.8 --format json
```

By default, the CLI checks each of its five reviewed releases listed by either checkout. Use `--version` to focus on one. A version introduced by the candidate gets its own **new coverage** result. Losing a listed version makes the comparison incomplete. The CLI cannot evaluate versions outside its reviewed set.

For a dependency change or an end-to-end run, save a single `check` or `live` result per side with `--format json`. Keep a result even if it exits 1. For instance, from a shell with `set -e` enabled, use the following commands.

```sh
node bin/mineflayer-compat.cjs check --installed ../mineflayer-base --version 26.1 --format json > base.json || test "$?" -eq 1
node bin/mineflayer-compat.cjs check --installed ../mineflayer --version 26.1 --format json > candidate.json || test "$?" -eq 1
node bin/mineflayer-compat.cjs compare --base base.json --candidate candidate.json --format markdown
```

The two reports must cover the same release and the same kind of evidence. Synthetic checks need matching CLI-pinned consumers. The app's installed versions may differ. Live reports need the same verified vanilla jar and suite. You can still compare two older live reports. When upgrading to the expanded suite, recapture both sides. Use two directories for newly added releases. Demos, multi-candidate files and truncated reports are rejected.

The report matches each check by name. A fix and a regression can occur in the same run even when the pass count stays flat. A check that fails on both sides stays visible, including both details. The comparison reports which inputs changed and leaves attribution to the reviewer. JSON retains all individual observations and source fingerprints.

For installed checks, `resolvedVersions` records Mineflayer and the minecraft-data and minecraft-protocol versions resolved from that bot. In comparisons, `installedPackages` shows both versions, what the checker used and whether the version changed. A missing version or an older capture leaves `changed` null. A package version can change while the files measured by a check stay identical.

## Select repository revisions

```sh
node bin/mineflayer-compat.cjs check --version 26.4 --mineflayer 4263 --node-minecraft-data 476 --minecraft-data 1358 --minecraft-data 1359 --format markdown
```

Each source can be a local repository directory, public PrismarineJS PR number or full commit SHA. Remote reads use public GitHub endpoints. Each PR resolves once. Use the reported SHAs to repeat the exact comparison after the branches change. Local labels fingerprint the selected files. Repeat `--minecraft-data` to hold the bot and loader constant. The default loader is the installed minecraft-data npm package.

```sh
node bin/mineflayer-compat.cjs check --version 26.1 --mineflayer ./node_modules/mineflayer --minecraft-data ./node_modules/minecraft-data/minecraft-data --format json
```

The checker reads the data repository's `data/dataPaths.json`, prepares the selected tables in memory and exercises the reviewed loader and event listener. It tests version declarations, registry indexes, login fixtures, block states, a stack round trip, the hotbar, a crafting recipe and hand events through both ProtoDef engines. The 26.4 component check verifies two registry references used by inventory clicks. These are targeted checks with the CLI's listed consumer versions. Run live mode for actual network traffic and server inventory confirmation.

The checker parses the listener registration and replays only recognized excerpts against synthetic inputs. An unsupported registration, loader or packet shape yields an incomplete result. The checker cannot establish the behavior of the entire plugin. A new version needs its own verified expectations and controls.

## Verify on vanilla

Use Java 17 for 1.20.4, Java 21 for 1.20.6 and the 1.21 releases, or Java 25 for 26.x. Supply your matching unmodified server jar and a file recording your existing EULA acceptance. The runner checks the server digest, creates a temporary loopback-only world and shuts it down after testing. Use only trusted local packages with their dependencies installed. Live mode executes them.

```sh
node bin/mineflayer-compat.cjs live --version 1.21.8 --mineflayer ./node_modules/mineflayer --server-jar ./server-1.21.8.jar --eula-file ./eula.txt
```

Use `--java` to select a Java executable. For 26.4, point `--mineflayer` at a trusted build with 26.4 support and use its matching jar. Optional `--minecraft-data` in live mode points to a **built node-minecraft-data package**. In check mode the same flag selects the raw minecraft-data repository.

For just the seven movement attribute and speed checks, run one bot with `--speed-only`. This also supports 1.20.4, 1.20.6, 1.21.1 and 26.2 when the installed client supports that version.

```sh
node bin/mineflayer-compat.cjs live --speed-only --version 1.20.4 --mineflayer ./node_modules/mineflayer --server-jar ./server-1.20.4.jar --eula-file ./eula.txt --format json > speed.json
```

Save the two runs as `before.json` and `after.json`. Compare matching suites with `node bin/mineflayer-compat.cjs review --base before.json --candidate after.json --out reports/speed`. A crash on join leaves the comparison incomplete. Check the recorded error before interpreting any movement results.

For a sprint failure, compare the server value with the target first. If vanilla stayed at walking speed, check the outgoing sprint action. If vanilla applied the boost, check the client's first step for an extra multiplier. The offline scan cannot measure either behavior.

The full live suite starts two bots in a fresh flat world. The table groups related checks.

| Check | Evidence |
|---|---|
| Spawn and tracking | Both bots join on the expected protocol and track each other. |
| Chunk loading | Both bots read bedrock and dirt under the player, then see vanilla place and remove a glass block overhead. This covers the spawn area. |
| Swings | An observer compares the actor's empty-hand swing packets to Mineflayer events. Both hands run through 26.1. On 26.4 vanilla chooses the hand for an empty punch, so only the main hand is checked. |
| Movement | One bot walks forward. Vanilla must record more than one block of travel, the observer must emit `entityMoved` for that bot and both final positions must agree with vanilla within 0.03 blocks. |
| Movement attribute | Check where the decoded speed property (`name` or `key`) is stored. Catch missing values and an accidental `undefined` key. |
| Ground speed | From rest on stone, compare the bot's first forward tick with 0.98 times vanilla's reported speed. Try base speeds 0.1, 0.2 and 0.05, Speed V, sprint and the return to walking. Verify the received modifier IDs, amounts and operations. |
| Entity metadata | Vanilla adds and removes glowing. The observer checks the actor's flags in the packet, `entityUpdate` and the tracked entity. |
| Sneak controls | The actor holds and releases sneak. The observer checks for both flag changes and the matching crouch events. |
| Chest open and close | The actor opens and closes a single chest while holding dirt. The other bot must see its lid open and close. Repeated viewer counts represent one state. |
| Immediate sneak placement | Facing the top of the chest, the bot enables sneak and immediately calls `activateBlock`. Both bots must see dirt above the chest, the window must stay closed and vanilla must deduct one dirt. |
| Held sneak placement | The same interaction waits for the observer to see the bot crouch. If crouch never arrives, the sequence fails at that step and the report says activation was never attempted. |
| Chest transfer and reopen | The actor deposits two of four dirt, closes the chest and opens it again. The fresh window must show two dirt on each side. After withdrawal a third window must show an empty chest and vanilla must confirm all four dirt on the player. |
| Equip and place | The actor starts with dirt in hand, switches to stone in another hotbar slot via `equip` and immediately calls `placeBlock`. Both bots must see stone and only the stone count may decrease. |
| Inventory synchronization | Vanilla changes a stone stack from three to five and then clears it. Each step checks the server inventory against the client's entire slot list and cursor. |
| Water potion shift-click | The actor moves a water bottle. The client and server must each have one bottle in slot 9 after the server processes the click. |

The actor aims before the immediate tests. Turning after pressing sneak can give a deferred input packet time to arrive. Chest results show client write order alongside the outcome. A chest opening with the item still in hand is a placement failure even when sustained sneak works.

Full 26.4 runs (`vanilla-v5`) include the 20 server checks and one **synthetic** split-stack check in a separate local inventory. No synthetic clicks reach the server. Other full runs use `vanilla-v4`. The focused `vanilla-speed-v1` suite is unchanged.

The live JSON identifies the suite, installed consumer versions, the physics entry file and the named Mineflayer plugins. Keep the repository revisions alongside the report to reproduce the installation. Older reports still compare within the same suite.

### Check which data each package loaded

Look for `minecraft-data for Mineflayer`, `minecraft-data for minecraft-protocol` and `minecraft-data for prismarine-registry` in the live report. These entries follow the actual imports by the bot loader, packet serializer and registry, including a local `--minecraft-data` override. Each shows the package version, the result of `supportFeature('sneakUsesEntityAction')`, the `entity_action.actionId` field type and the first 12 hex digits of the selected protocol's SHA-256. A generated loader without a manifest appears as `unversioned`.

For example, on 1.21.4 the registry can select sneak actions while the serializer still expects a numeric `varint` instead of a named `mapper`. Compare both entries alongside the observed chest and sneak behavior. Different versions alone do not count as a failure. `not observed` means the worker could not identify the import. `not recorded` means a saved report lacks that entry.

## Reports

The CLI supports `--format text`, `--format markdown` and `--format json`. Redirect stdout to save a single result. Use `node bin/mineflayer-compat.cjs --help` for all commands. Exit 2 takes precedence over findings. Invalid input can stop a command before any report exists.

| Command | Exit 0 | Exit 1 | Exit 2 |
| --- | --- | --- | --- |
| `classify` | Plan prepared | — | Plan needs evidence |
| `scan` | No finding within scope | Requested or intended failure, or a title missed by all filters | Incomplete scan |
| `demo`, `check`, `live` | Executed checks passed | A mismatch | Missing or invalid evidence |
| `compare`, `review` | No new failure, existing failures can remain | A regression, failure in new coverage or failure without a base | Incompatible or incomplete inputs |
| `mocha` | No new failure or selection gap | Missed title or new failure | Incomplete test evidence |
| `loop`, `verify` | No new work or changes verified | Pending or rejected changes | Verification incomplete |
| `evaluate` | Assessment complete | — | Provisional assessment or invalid input |

A scan can flag a failure on the intended combination even if the bot pin already failed. The nested comparison can then exit 0. The deliberately substituted parent is diagnostic. Open `release.md` for PR conflicts and CI failures even when a scan exits 0. Null counts mean the tool could not measure selection. A measured zero means it could.

## Sharing results

Include the report’s `creditMarkdown` once beside the observation in each reply, handoff or PR comment that uses it. Keep the version and scope intact. Link the supporting report or shareable inputs so another reviewer can check the claim. For example, a replay with v1.2.0 produced this result.

> On [the saved vanilla 26.4 runs](examples/README.md#vanilla-264-demo-inputs), swapping data #1359 for #1358 under loader #476 changed the swing hand and left the client and server disagreeing about the potion slot.
>
> Verified by [mineflayer-compat v1.2.0](https://github.com/VasilisDragon/mineflayer-compat/tree/v1.2.0) · saved vanilla results

“Verified by” covers the recorded checks, including failures. The line alone cannot verify a diagnosis, an entire reply or a merge recommendation. Label independent tests and hypotheses separately. Plans, incomplete runs and scores based on supplied decisions use “Report generated by”. JSON also records `toolName`, `toolVersion` and `toolUrl`. Development builds link to the project, so include the revision and any local changes needed for a rerun. [Guidance for agents](AGENTS.md#return-the-decision)

## License

[MIT](LICENSE). Keep the applicable copyright and license notices when redistributing the software. [NOTICE.md](NOTICE.md) covers the Mineflayer listener excerpts.
