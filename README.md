# mineflayer-compat

Find out which Mineflayer, loader and data revisions belong together, what changed for the bot, and which tests CI might miss. Run locally with Node.js 24 or newer. The CLI uses deterministic checks. An AI agent is optional.

**[26.4 integration results](reports/26.4/README.md)** · [Saved 26.4 comparison](docs/index.html) · [Example requests](examples/requests.md) · [Source](https://github.com/VasilisDragon/mineflayer-compat)

Download the source and open `docs/index.html` locally to see the evidence without installing anything. For the commands below, start in the extracted project folder.

## What local checks caught

- [All 18 gameplay tests for 26.4](https://github.com/PrismarineJS/mineflayer/pull/4263#issuecomment-7858684749) passed unfiltered, but none of the 29 CI filters selected them locally. Adding a missing `v` to the suite title let all 18 run and pass with `-g "26.4v"`.
- [A bot crashed on join in vanilla 1.20.4](https://github.com/PrismarineJS/mineflayer/pull/3950#issuecomment-7870522124) because the movement speed attribute arrived as `prop.name`. With the same physics revision and a local `prop.key ?? prop.name` fallback, the bot joined and passed all seven speed checks.

Try the [offline demo](#verify-a-proposed-fix) with Node.js 24+ and Git. It replays a separate off-hand fix across four versions (**40/44 → 44/44** synthetic checks).

## Ask your coding agent

Open the extracted folder containing `AGENTS.md` in a coding agent that can run terminal commands. With Node.js 24+ installed, paste this and change the version as needed.

> Read ./AGENTS.md and run the open PR scan for Java 26.4. Tell me the biggest risk, what you verified, what’s still untested, and what to check next. Link the report and credit the tool for the checks it ran. Don’t change code or post anything.

You can start with just the version. The [agent instructions](AGENTS.md) cover installation, discovery and verification. The scan reads public GitHub data and writes reports locally. It never posts comments, pushes changes or runs incoming PR tests. Your agent may send context to its model provider.

**Reviewing a release?** Open [the dependency report](examples/requests.md#dependency-and-release-report) in the new scan directory. `release.md` shows which PR targets which branch and what the bot pins. Supply package release PRs with `--links` and `--via gh` to check published revisions and trace merged changes through the loader’s data pin. Agents can read `release.json`.

**Reviewing one PR?** Paste this with the link into your coding agent.

> Read ./AGENTS.md and review this PR with mineflayer-compat. Compare the requested revision with related changes. Use public CI logs and the tool’s synthetic checks. Tell me what blocks merging, what you verified and what you couldn’t test. Link the report and include its credit line. Don’t install the PR, start a server, change code or post anything.

In a terminal, add `--target PR_URL` to the version scan below. This keeps discovery on. The first section of `summary.md` identifies the requested revision and any changes built on it. For a Mineflayer parent, the scan checks both bot revisions with the same proposed loader and data. Companion PRs get dependency and CI evidence only.

With an existing GitHub CLI login, add `--job-logs` alongside `--via gh` to group matching failures by PR and revision. Open `release.md` for job links and gaps. [Examples for PRs, lists and local checkouts](examples/requests.md#copy-one-request).

**Want a first look without GitHub?** After installing dependencies, ask “Read ./AGENTS.md and replay the included Java 26.4 captures offline. Which combination failed and why?” The included [viewer](docs/index.html) also works without installation.

## Run the same scan yourself

```sh
npm ci --ignore-scripts --no-audit --no-fund
node bin/mineflayer-compat.cjs scan --version 26.4 --via gh
```

Install once. In Windows PowerShell, use `npm.cmd` for the first command. Omit `--via gh` for anonymous reads if you don’t have GitHub CLI configured. Each run creates a new **`reports/scan-*/summary.md`**. Read that first. Exit 0 means no findings in scope, 1 means review a finding and 2 means incomplete. [What gets checked](examples/requests.md#one-request)

Discovery searches open PR titles and descriptions. If more than 40 PRs match or the required revisions are ambiguous, the scan reports incomplete evidence. Retry with [a focused list](examples/requests.md#classify-a-list) using `--links prs.txt` for the bot, loader and matching data. Both `--links` and `--pr` replace discovery. A single PR alone can leave the comparison incomplete.

## Sort a stack of PRs

Try the [14-PR snapshot](examples/prs-26.4.json) offline with Node 24+. Classification works before installing dependencies.

```sh
node bin/mineflayer-compat.cjs classify --version 26.4 --focus inventory --snapshot examples/prs-26.4.json --out reports/plan
```

Read `reports/plan/summary.md`. The proposed loader selects data #1359. Its parent #1358 gives a separate check with the same bot and loader. The plan also identifies which installed companions to inspect, and which changes need separate verification.

For current public PrismarineJS PRs, replace `--snapshot examples/prs-26.4.json` with `--links prs.txt` and choose a new output folder. [How to supply links and use the plan](examples/requests.md#classify-a-list)

To try the tool without GitHub access, ask for a comparison of the included 26.4 captures. The command in [the walkthrough](examples/README.md#a-version-update-example) uses saved vanilla evidence.

## Verify a proposed fix

With Node.js 24+, Git and a fresh output directory, run the offline example from this folder.

```sh
npm ci --ignore-scripts
npm run loop -- --plan examples/loop/demo.json --worker examples/loop/example-worker.cjs --out reports/loop-demo
```

Open **`reports/loop-demo/index.html`**. Four synthetic off-hand failures become one task. A script applies a known edit to a copy, then the verifier replays the patch against all four releases. Expect **40/44 → 44/44**. This example uses no AI, Java or server.

**[Use your own agent or review changes by hand](examples/loop/README.md)** · [See the example plan](examples/loop/demo.json)

## Get a review in one command

After installing dependencies, try the included vanilla captures.

```sh
npm run review:demo
```

Open **`reports/demo/index.html`**. Expect exit 1 for the deliberate control below. This replays saved vanilla 26.4 observations. It does not start a server.

| Mineflayer #4263 setup | Passed | What changed |
| --- | --- | --- |
| Its pinned loader and data | 13/13 | Baseline |
| Loader #476 and its intended data #1359 | 13/13 | All tested behavior matched the baseline |
| Loader #476 with parent #1358 deliberately substituted | 11/13 | A main-hand swing appeared as off-hand. The client showed the potion in slot 9 while the server kept it in slot 0. |

Only the substituted combination generated tasks. These saved runs predate the seven speed checks. [Inspect all three revisions and observations](examples/README.md#a-version-update-example).

For your own installed Mineflayer checkout or two installed branches, run one of these commands from this project.

```sh
npm run review -- --candidate ../mineflayer
npm run review -- --base ../mineflayer-base --candidate ../mineflayer
```

Open **`reports/index.html`**. Directory inputs run offline synthetic checks for reviewed versions the checkout declares. They cover the loader, registries, pinned downstream consumers and swing behavior. Use saved `live` JSON for real gameplay, including block placement, movement and inventory. A clean result applies only to the checks shown.

| Reader | Output |
| --- | --- |
| Maintainer | `index.html` opens offline. Inspect a check or download one task. |
| CI | `summary.md` gives the verdict, totals and changed checks. |
| Your agent | `tasks.json` groups affected releases into investigation tasks. |
| Reproduction | `review.json` retains the queue, every check, both observations and recorded inputs. |

**[Use a matrix or connect your agent](examples/automation.md)** · [Optional GitHub Actions workflow](examples/actions/README.md)

## Why compare the whole installation?

A single bot can load different data through its registry, packet serializer and dependencies. The live report records [which data each package loaded](#check-which-data-each-package-loaded). To isolate the effect of changing only the data, keep loader #476 fixed and compare the substituted parent with its intended revision.

```sh
node bin/mineflayer-compat.cjs compare --base examples/live/loader-476-parent-1358-26.4.json --candidate examples/live/loader-476-data-1359-26.4.json --format markdown
```

Expect two fixes and eleven unchanged checks in this saved comparison. It says nothing about untested interactions.

## Try it

After installing dependencies, run the tests and synthetic examples.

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

This offline shortcut reads the local Mineflayer version list and swing listener, then checks its resolved minecraft-data loader and bundled data with the CLI's pinned consumers. It records the minecraft-protocol version for context without running that package. A pass here can miss an older copy of minecraft-data nested under the app's registry.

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

Supply Java 21 for the 1.20 and 1.21 releases or Java 25 for the 26.x releases, your matching unmodified server jar and a file recording your existing EULA acceptance. The runner checks the server digest, creates a temporary loopback-only world and shuts it down after testing. Use only trusted local packages with their dependencies installed. Live mode executes them.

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

The full live suite starts two bots in a fresh flat world and checks the following behaviors.

| Check | Evidence |
|---|---|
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

Use `--format text`, `--format markdown` or `--format json`. Redirect standard output to save a report. The CLI does not post results. The source includes selected local observations. Supply your own server jar for live tests.

| Exit | Single run | Comparison |
|---|---|---|
| 0 | All executed checks passed | No new failures. Existing failures may remain. |
| 1 | At least one compatibility mismatch | At least one regression or failure in new coverage |
| 2 | Incomplete run, setup error or invalid input | Incomplete or incompatible inputs, including a dropped version |

Exit 2 takes precedence over 1. Input validation errors go to stderr. For `scan`, the combined result includes CI selection and any failures on the intended combination, even if the same checks already fail on the bot pin. A deliberately substituted parent is diagnostic only. A changed failure description in an ordinary `review` is advisory. Compare the observations before attributing a new cause.

## Sharing results

Copy the report’s credit line into the PR description or comment next to the results. JSON reports and individual tasks include the same ready-to-paste line as `creditMarkdown`, alongside `toolName`, `toolVersion` and `toolUrl`. Text, Markdown and HTML reports show it automatically.

> Verified by [mineflayer-compat v1.2.0](https://github.com/VasilisDragon/mineflayer-compat/tree/v1.2.0) · saved vanilla results

“Verified by” identifies the checks or comparison, including any failures. Plans and incomplete runs get a neutral “Report generated by” line. Keep independent testing separate. The [agent guide](AGENTS.md#return-the-decision) covers drafts and handoffs. Nothing is posted automatically.

## License

[MIT](LICENSE). See [NOTICE.md](NOTICE.md) for the Mineflayer listener excerpts.
