# Mineflayer Java 26.4 · local integration results

[Mineflayer #4261](https://github.com/PrismarineJS/mineflayer/pull/4261) · Java 26.4 · protocol 778 · December 19–20, 2026 UTC. These local results cover the revisions below. The Actions links point to the original jobs. This study did not test 26.4.1.

The original Mineflayer [#4263](https://github.com/PrismarineJS/mineflayer/pull/4263) dependencies passed **15 of 20 live checks** on both vanilla and Paper. All five failures involved speed. Combining the PRs introduced a main-hand swing failure. With both movement changes and a local swing correction, the combined build passed **20 of 20 on each server**. Upstream CI and published packages need separate checks.

[Results JSON](results.json) · [Revisions](#revisions) · [Live checks](#live-264-checks) · [Remaining checks](#what-still-needs-review) · [How to run](#running-the-checks)

The [offline viewer](../../docs/index.html) shows an earlier [three-way comparison](../../examples/README.md#vanilla-264-demo-inputs). Its pinned installation passed 13/13. The suite here adds seven speed and movement attribute checks, of which the original pins passed two. The [stack-splitting test](#why-the-dependency-versions-matter) below ran separately.

## Why the dependency versions matter

I ran five existing Mocha cases without retries or changes to the tests. The 26.1 anvil control passed in all four setups and is outside these totals.

| minecraft-data | prismarine-item | [Chunk light](https://github.com/PrismarineJS/prismarine-chunk/blob/1396cfd968654dc932b7eaf0a496787075862f0b/test/light26.js#L5-L43) | [Brittle ice](https://github.com/PrismarineJS/prismarine-physics/blob/7903a28bd3f9045a6e5db9c01a4d2cfb66a1b202/test/basic.test.js#L46-L64) | [Menus & stack splitting](https://github.com/PrismarineJS/prismarine-windows/blob/d75a506daa080d10f2045036cd0568a1db604535/test/menus26.js#L4-L43) | Total |
| --- | --- | ---: | ---: | ---: | ---: |
| 3.120.0 | 1.18.0 | 0/2 | 0/1 | 0/2 | 0/5 |
| 3.120.0 | [#193](https://github.com/PrismarineJS/prismarine-item/pull/193) | 0/2 | 0/1 | 0/2 | 0/5 |
| Combined loader | 1.18.0 | 2/2 | 1/1 | 1/2 | 4/5 |
| Combined loader | [#193](https://github.com/PrismarineJS/prismarine-item/pull/193) | 2/2 | 1/1 | 2/2 | 5/5 |

[Chunk CI](https://github.com/PrismarineJS/prismarine-chunk/actions/runs/48634115499/job/149465683189), [physics CI](https://github.com/PrismarineJS/prismarine-physics/actions/runs/48634127394/job/149465730453) and [windows CI](https://github.com/PrismarineJS/prismarine-windows/actions/runs/48634128537/job/149465734403) all hit `Do not have data for 26.4`. With the combined loader and item 1.18.0 the split-stack test got further and hit a null cursor. In separate fresh installs with the app pinned to item 1.18.0, [windows' item range](https://github.com/PrismarineJS/prismarine-windows/blob/d75a506daa080d10f2045036cd0568a1db604535/package.json#L18) still allowed 1.18.0. Raising its minimum to the local build containing [#193](https://github.com/PrismarineJS/prismarine-item/pull/193) got the whole menu file from 2/3 to 3/3 while the app kept its old pin.

## Revisions

| Project | Inputs |
| --- | --- |
| Mineflayer | [#4261](https://github.com/PrismarineJS/mineflayer/pull/4261) [6b9cbb17](https://github.com/PrismarineJS/mineflayer/commit/6b9cbb17a45020bd12d5c819d58bf152fd6d0a66) → [#4263](https://github.com/PrismarineJS/mineflayer/pull/4263) [9257eb28](https://github.com/PrismarineJS/mineflayer/commit/9257eb282d4429ff700a9f00d3a943a5549cf079) + [master 34bcfd25](https://github.com/PrismarineJS/mineflayer/commit/34bcfd254585f6cda0da17cb4b0f88537fdc7659). Movement change [#3950](https://github.com/PrismarineJS/mineflayer/pull/3950) [b026de38](https://github.com/PrismarineJS/mineflayer/commit/b026de381ab90e44c15189a1621511d28d8341b7) added separately. |
| minecraft-data | [#1358](https://github.com/PrismarineJS/minecraft-data/pull/1358) [0ef6b67e](https://github.com/PrismarineJS/minecraft-data/commit/0ef6b67ee5347982fdbdcf8dd840fa475859ac0d) → [#1359](https://github.com/PrismarineJS/minecraft-data/pull/1359) [a2dc0aed](https://github.com/PrismarineJS/minecraft-data/commit/a2dc0aedf163d9aa386d9acc1b8d5ff3448113f8) + [master 0472b895](https://github.com/PrismarineJS/minecraft-data/commit/0472b895985a7be903a86dfd8ce814c1edb8d8d2) |
| node-minecraft-data | [#476](https://github.com/PrismarineJS/node-minecraft-data/pull/476) [178cb466](https://github.com/PrismarineJS/node-minecraft-data/commit/178cb46648cf6618bf7c6fe0d89483d893059de3) + [master d5aca536](https://github.com/PrismarineJS/node-minecraft-data/commit/d5aca53602519535462b0e83197c640123356aa3), pointing to the combined data |
| node-minecraft-protocol | [#1560](https://github.com/PrismarineJS/node-minecraft-protocol/pull/1560) [bac35d68](https://github.com/PrismarineJS/node-minecraft-protocol/commit/bac35d685f3405ae2474330f0e0f3722e4979340) → [#1561](https://github.com/PrismarineJS/node-minecraft-protocol/pull/1561) [75b39a11](https://github.com/PrismarineJS/node-minecraft-protocol/commit/75b39a1189fe2b6ee8e843d7a61d0ceefe554136) |
| prismarine-chunk | [#353](https://github.com/PrismarineJS/prismarine-chunk/pull/353) [1396cfd9](https://github.com/PrismarineJS/prismarine-chunk/commit/1396cfd968654dc932b7eaf0a496787075862f0b) |
| prismarine-item | [#193](https://github.com/PrismarineJS/prismarine-item/pull/193) [fceda3be](https://github.com/PrismarineJS/prismarine-item/commit/fceda3be1e8bed07b52d83abe19dfb9b7a4eae85) |
| prismarine-windows | [#143](https://github.com/PrismarineJS/prismarine-windows/pull/143) [d75a506d](https://github.com/PrismarineJS/prismarine-windows/commit/d75a506daa080d10f2045036cd0568a1db604535) |
| prismarine-physics | [#174](https://github.com/PrismarineJS/prismarine-physics/pull/174) [7903a28b](https://github.com/PrismarineJS/prismarine-physics/commit/7903a28bd3f9045a6e5db9c01a4d2cfb66a1b202) with [#168](https://github.com/PrismarineJS/prismarine-physics/pull/168) [a5e8998f](https://github.com/PrismarineJS/prismarine-physics/commit/a5e8998f75709a4c448e99cea74fc7b77412132e) added separately |

For the data merge I kept `dataPaths.json` from [#1359](https://github.com/PrismarineJS/minecraft-data/pull/1359) and the other 12 conflicting files from [#1358](https://github.com/PrismarineJS/minecraft-data/pull/1358). Two files merged cleanly but needed a second look. I kept [#1358](https://github.com/PrismarineJS/minecraft-data/pull/1358)'s enchantment schema and feature list so the merge didn't restore [`entityActionUsesStringMapper`](https://github.com/PrismarineJS/minecraft-data/commit/cc7763a9547e90c926c2284825856903531801c2). The generated `protocol.json` matched [#1358](https://github.com/PrismarineJS/minecraft-data/pull/1358) byte for byte. Data tests passed 3,331 directly and 3,349 after adding master, with 90 pending in each. The combined loader passed 924 tests, returned 97 registries and 2,107 vanilla recipes, and kept [Bedrock 1.26.70](https://github.com/PrismarineJS/minecraft-data/commit/f389277c216ea12241899bc2229f24ad891ca425).

## Live 26.4 checks

Each stage used a fresh local world. Vanilla and Paper 26.4 build 71 ALPHA without gameplay plugins had identical outcomes wherever both ran. The [#3950](https://github.com/PrismarineJS/mineflayer/pull/3950)-only step ran on vanilla. The combined column includes Mineflayer master, the reconciled loader and data, and the protocol, chunk, item, windows and physics PRs listed above. Each subsequent column adds one change to the previous column.

| Check | [#4263](https://github.com/PrismarineJS/mineflayer/pull/4263) pins | Combined PRs | + [#3950](https://github.com/PrismarineJS/mineflayer/pull/3950), vanilla only | + physics [#168](https://github.com/PrismarineJS/prismarine-physics/pull/168) | + local swing fix |
| --- | --- | --- | --- | --- | --- |
| Spawn and tracking | pass | pass | pass | pass | pass |
| Chunk loading | pass | pass | pass | pass | pass |
| Empty main-hand swing | pass | fail | fail | fail | pass |
| Movement | pass | pass | pass | pass | pass |
| Entity metadata | pass | pass | pass | pass | pass |
| Sneak controls | pass | pass | pass | pass | pass |
| Chest open and close | pass | pass | pass | pass | pass |
| Immediate sneak placement | pass | pass | pass | pass | pass |
| Held sneak placement | pass | pass | pass | pass | pass |
| Chest transfer and reopen | pass | pass | pass | pass | pass |
| Equip and place | pass | pass | pass | pass | pass |
| Inventory synchronization | pass | pass | pass | pass | pass |
| Water potion shift-click | pass | pass | pass | pass | pass |
| Default walk | pass | pass | pass | pass | pass |
| Fast walk | fail | fail | pass | pass | pass |
| Slow walk | fail | fail | pass | pass | pass |
| Speed V | fail | fail | pass | pass | pass |
| Sprint speed | fail | fail | fail | pass | pass |
| Walk after sprint | fail | fail | pass | pass | pass |
| Movement attribute | pass | pass | pass | pass | pass |
| **Passes per server** | **15/20** | **14/20** | **18/20** | **19/20** | **20/20** |

- **Speed.** The [first tick check](https://github.com/VasilisDragon/mineflayer-compat/blob/v1.1.0/lib/live-speed.cjs#L31-L48) measured 0.33124 blocks from rest on vanilla with [#3950](https://github.com/PrismarineJS/mineflayer/pull/3950). With [#168](https://github.com/PrismarineJS/prismarine-physics/pull/168) it measured the expected 0.25480. Earlier checks cover the [1.20.4 attribute fallback](https://github.com/PrismarineJS/mineflayer/pull/3950#issuecomment-7870522124) and [1.21.4 sprint modifier](https://github.com/PrismarineJS/prismarine-physics/pull/168#issuecomment-7870534612).
- **Swing.** The [updated mapping](https://github.com/PrismarineJS/minecraft-data/commit/56386d033e6e63462a955379e67fd18a3d39220f) returned `main_hand`. The [listener](https://github.com/PrismarineJS/mineflayer/blob/9257eb282d4429ff700a9f00d3a943a5549cf079/lib/plugins/entities.js#L166-L171) only recognized numeric zero. I used `packet.hand === 0 || packet.hand === 'main_hand'` as the condition. The [live check](https://github.com/VasilisDragon/mineflayer-compat/blob/v1.1.0/lib/live-clients.cjs#L84-L112) then agreed with the packet. [Previous two-bot result](https://github.com/PrismarineJS/mineflayer/pull/4263#issuecomment-7852050771).
- **Independent regression check.** In a separate run I changed only [#4263](https://github.com/PrismarineJS/mineflayer/pull/4263)'s data and loader. The original [gameplay suite](https://github.com/PrismarineJS/mineflayer/blob/9257eb282d4429ff700a9f00d3a943a5549cf079/test/gameplay26Test.js#L58-L64) passed 18/18. Extending its swing case to exercise both hands as numbers and strings gave 17/18, then 18/18 with the corrected listener.

## What still needs review

- **Teleports.** The [queued test](https://github.com/PrismarineJS/mineflayer/blob/9257eb282d4429ff700a9f00d3a943a5549cf079/test/internalTest.js#L2670-L2706) expects two replies. The [gameplay test](https://github.com/PrismarineJS/mineflayer/blob/9257eb282d4429ff700a9f00d3a943a5549cf079/test/gameplay26Test.js#L190-L202) expects the latest. I forced a second correction on six Paper joins. Five had both corrections in the same tick. The original behavior confirmed only ID 2 on three. A local change sent 1 then 2 on two. The remaining join crossed a tick boundary. All six landed correctly and stayed connected. This experiment was separate from the 20 checks above.
- **Mineflayer tests.** On the integrated checkout I corrected missing velocity fields in the [gravity test](https://github.com/PrismarineJS/mineflayer/blob/9257eb282d4429ff700a9f00d3a943a5549cf079/test/internalTest.js#L508-L541) and related fixtures, then updated the teleport and placement assertions for the packets being sent. This left one 26.4 internal failure, the queued teleport test. With the local ordered replies and matching tests, 65 internal tests passed and one was pending on each of 26.4 and 26.1. The order of replies still needs a decision.
- **External tests.** On the revised build I changed only [`trade.js`](https://github.com/PrismarineJS/mineflayer/blob/ad4af12611fd55309bb387b2b416212bffb0eddf/test/externalTests/trade.js#L22-L32) between two vanilla runs, taking it from [#4206](https://github.com/PrismarineJS/mineflayer/pull/4206) [ad4af126](https://github.com/PrismarineJS/mineflayer/commit/ad4af12611fd55309bb387b2b416212bffb0eddf). Results went from 50/55 to 55/55 with retries off. The [earlier comment](https://github.com/PrismarineJS/mineflayer/pull/4263#issuecomment-7858684749) covers the inventory reset and [gameplay suite title](https://github.com/PrismarineJS/mineflayer/blob/9257eb282d4429ff700a9f00d3a943a5549cf079/test/gameplay26Test.js#L31) that missed the CI filter.
- **Generated data.** Separately I replayed existing output from generator [#100](https://github.com/PrismarineJS/minecraft-data-generator/pull/100) [e97923c0](https://github.com/PrismarineJS/minecraft-data-generator/commit/e97923c0a40e9b527724c88557a5b31d36036a16) → [#101](https://github.com/PrismarineJS/minecraft-data-generator/pull/101) [00ad6bae](https://github.com/PrismarineJS/minecraft-data-generator/commit/00ad6baee6449189f4f4d97b4129584537331099) with importer [#1366](https://github.com/PrismarineJS/minecraft-data/pull/1366) [d96cc4a3](https://github.com/PrismarineJS/minecraft-data/commit/d96cc4a30aa25631cf93017de9ebafb9bfaa0c01). The [PR job](https://github.com/PrismarineJS/minecraft-data-generator/actions/runs/50536975505/job/155936035413) hit a Maven 429. The [push build](https://github.com/PrismarineJS/minecraft-data-generator/actions/runs/50536972522) supplied the artifact. Following the [serializer discussion](https://github.com/PrismarineJS/minecraft-data/pull/1366#discussion_r4988960039) and [folder change](https://github.com/PrismarineJS/minecraft-data/pull/1366#discussion_r4990151915), the local replay needed to load the schema before switching branches and skip directories in the dataPaths file audit. This was an artifact replay, separate from the first 20/20 live result.
- **Release checks.** Recheck [protocol timeouts](https://github.com/PrismarineJS/node-minecraft-protocol/actions/runs/48122118064/job/147675335339), [#4261 CI](https://github.com/PrismarineJS/mineflayer/actions/runs/48122262931) and [#4263 CI](https://github.com/PrismarineJS/mineflayer/actions/runs/48634141372) with the intended data commit and again with the published package versions. Compare a clean install with an app upgrading its existing lockfile.

## Running the checks

Install dependencies from the tool directory with Node.js 24 or newer and `npm ci --ignore-scripts --no-audit --no-fund`. Repeat that step in each checkout if using both historical versions.

**Inspect open PRs.** The [v1.2.0 scan](https://github.com/VasilisDragon/mineflayer-compat/blob/v1.2.0/README.md#L36-L46) uses current GitHub data, so results can change. Use the command below with an existing GitHub CLI login or omit both flags after `26.4` for anonymous reads. The scan does not assemble the combined build or start a server.

```sh
node bin/mineflayer-compat.cjs scan --version 26.4 --via gh --job-logs
```

**Test an installed build.** The original 20 checks used [v1.1.0](https://github.com/VasilisDragon/mineflayer-compat/blob/v1.1.0/README.md#L172-L182) (`vanilla-v4`). Use Java 25, the official 26.4 server jar, your existing EULA acceptance file and a trusted Mineflayer installation with the [chosen revisions](#revisions) already applied. Replace the paths below. The CLI checks the vanilla jar and executes the installed code. Paper required a separate launcher.

```sh
node bin/mineflayer-compat.cjs live --version 26.4 --mineflayer ../app/node_modules/mineflayer --server-jar ./server-26.4.jar --eula-file ./eula.txt --format json > vanilla-26.4.json
```

The [v1.2.0 full run](https://github.com/VasilisDragon/mineflayer-compat/blob/v1.2.0/README.md#verify-on-vanilla) uses `vanilla-v5` for 26.4. It reports 20 server checks plus one synthetic split-stack check. Save both sides with the same suite before comparing. [Results JSON](results.json) summarizes this experiment. Use individual captures like `vanilla-26.4.json` as inputs to `compare` or `review`.

Verified by [mineflayer-compat v1.1.0](https://github.com/VasilisDragon/mineflayer-compat/tree/v1.1.0) for live checks with a separate local launcher for Paper. [v1.2.0](https://github.com/VasilisDragon/mineflayer-compat/tree/v1.2.0) for PR discovery and follow-up verification. Package suites, the generator replay and the Paper join experiment ran independently.
