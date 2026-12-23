# What reviewers could tell from the reports

[Back to the CLI](../README.md) · [Independent discovery](discovery.md) · [Example requests](../examples/requests.md)

The most useful change in these trials was a small question. On Java 1.21.11, none of three short reviews of the revised report fully traced both published packages through their changes. Six follow-ups across the two report versions identified both PR pairs and the data pin when asked directly.

> Give one line per npm release with its version, matching release PR, included change PR, any published data pin, and what was actually tested.

One follow-up still described the confirmed pin as uncertain. This question now appears in the [release review instructions](../examples/requests.md#dependency-and-release-report).

## How to read the results

These local trials covered the first release and development copies based on [v1.1.0](https://github.com/VasilisDragon/mineflayer-compat/tree/v1.1.0) during work on [v1.2.0](https://github.com/VasilisDragon/mineflayer-compat/tree/v1.2.0). They measured three different tasks. Could a reviewer produce a report, answer specific questions about it, and convey the important facts in a short reply?

Reviewers received fresh contexts. The factual tasks used a checklist fixed before scoring each round. Reviewers did not get earlier answers, the checklist or the independent checks used for grading. Each correct fact earned one point. Missing or contradictory answers earned zero. Answers could earn a point for recognizing when the evidence left something unknown. The checklist scored only the requested facts. A full score can coexist with an unsupported claim elsewhere.

There was generally one response per task, model and condition. Permissions and tools differed. The Opus comparisons used Claude Code at low effort. Sol labels follow the recorded sessions. Some prompts or instructions changed alongside the reports. The tables summarize recorded results. They do not establish a model ranking, time saved, or a minimum model requirement. Private transcripts and working directories are excluded.

## First use on Java 26.4

| Task | Sessions | Result |
| --- | --- | --- |
| Run the original open PR scan | Sol 6.1 and Sol 6.2 | Both completed the scan from fresh copies. |
| Install and run the revised scan | Sol 6 and Opus 5.5 | Both selected the same revisions and returned the same findings. |
| Compare the saved vanilla captures | Sol 5.6 | Correctly identified the two failures in the substituted parent. |
| Read the same documentation and existing scan | Fable 5.1, Fable 5.2, Opus 4.8 and Opus 5.5 | All four supplied workable commands. Fable 5.1 overstated what static title matching could prove. Opus 4.8 confused test titles with PR titles. |

The four scans found 20 search hits, classified 17 PRs and selected three revisions. Both the bot pin and the intended stack passed 12/12 synthetic checks. The deliberate parent substitution passed 10/12. All 29 workflow filters missed the 18 changed titles in static inspection. The [saved vanilla comparison](../examples/README.md#vanilla-264-demo-inputs) separately recorded 13/13 and 11/13. These trials had different inputs and tasks. The first Opus 4.8 reading session also recorded auxiliary Haiku 4.5 use.

## Running commands under restrictions

Each cell counts fresh reports written for two tasks, a 26.4 scan and a replay, each requested once in ordinary language and once as an exact command. A successful wrapper exit alone earned no credit.

| Trial | Opus 4.8 | Opus 5.5 | GPT-5.6 Sol |
| --- | --- | --- | --- |
| v1.1.0 with restricted shell commands | 2/4 | 4/4 | No trial |
| Development build with revised instructions | 4/4 | 4/4 | 4/4 |
| Repeat after report changes | 4/4 | 4/4 | 3/4 |

The original Opus 4.8 sessions failed when combined shell commands were denied. Both exact commands worked. In the repeat, a GitHub search failed and Sol described checks that had never started. A separate retry succeeded. The table preserves the first result. When shown the clarified interruption report, all three readers recognized that no compatibility tests ran.

## Guided factual scores

Each arrow goes from earlier to revised evidence for the same task. The 26.4 trial had six questions per model. The other rows combine three six-question tasks on one release. Some rows reuse the preceding round as a baseline. Do not sum the rows as independent samples.

| Release and report change | Opus 4.8 | Opus 5.5 | GPT-5.6 Sol | All readers |
| --- | --- | --- | --- | --- |
| 26.4, add dependency and release report | 6 → 6 | 6 → 6 | 5 → 6 | 17 → 18 of 18 |
| 26.1, add publication evidence¹ | 15 → 14 | 18 → 18 | 16 → 16 | 49 → 48 of 54 |
| 26.1, show installed versions | 14 → 13 | 18 → 18 | 16 → 16 | 48 → 47 of 54 |
| 1.21.11, revise release summary | 14 → 16 | 18 → 18 | 16 → 16 | 48 → 50 of 54 |

¹ The new evidence changed the expected answers to two questions. On the four unchanged items, the combined score moved from **31/36 to 32/36**.

**26.4.** The same 18 PR revisions appeared on both sides. The six questions covered the loader base and data pin, patch release membership, failures without an established cause, the limits of the data fix, test selection and consumer installation. Sol initially grouped data #1359 and protocol #1561 with 26.4.1. All three assigned both to 26.4 with the new report. Earlier free-form reviews sometimes transferred failure causes between unrelated jobs. Showing job evidence separately helped readers leave unknown causes open.

**26.1 and 1.21.11.** Each reviewer saw a scan alone, a scan with an installed comparison, then a separate version of the second task explicitly asking for branch and revision details. The original wording asked for a branch while the checklist required additional details. This affected scores. The six checks covered the discovery limit, selected stack, loader target and pin, CI evidence, npm publication history and observed behavior.

| Input | What the evidence established |
| --- | --- |
| 26.1 | Search found 117 matching records among 171 hits. A separate six-PR list selected [Mineflayer #3854](https://github.com/PrismarineJS/mineflayer/pull/3854) alone. The historical workflow could not be interpreted. Both installed comparisons passed 10/11 checks with the same off-hand failure. |
| 1.21.11 | Search found 52 matches among 66 hits. A separate six-PR list selected [Mineflayer #3781](https://github.com/PrismarineJS/mineflayer/pull/3781) alone. The [4.35.0 release](https://github.com/PrismarineJS/mineflayer/pull/3832) included that change. The [3.105.0 loader release](https://github.com/PrismarineJS/node-minecraft-data/pull/435) pinned data at `160f38f2`, which included [data #1144](https://github.com/PrismarineJS/minecraft-data/pull/1144). |

Both searches exceeded the limit of 40. Neither historical scan could select a full stack. The installed checks ran separately. On both releases, action 3 produced `entityEat` where `entitySwingArm` was expected. Comparison exit 0 meant the failure already existed.

## What the scores missed

- **Missing measurements.** In the initial 26.1 hands-on task, two of three reviewers read an unrecognized workflow as zero matching tests. After the report distinguished an unknown count from a measured zero, all three identified the count as unknown in the retest.
- **Package changes.** Once the 26.1 comparison displayed installed versions, all three CLI reviewers identified both changed packages and the limit of the protocol evidence, up from zero. The guided score fell by one point. The hands-on question captured something the checklist missed.
- **Release history.** Opus 5.5 earned 18/18 on both 1.21.11 checklists. In a separate short review of the revised report it named both changes but omitted the connection through the published data pin. All three readers traced both paths when asked about releases alone.
- **Requested revisions.** In a separate first-use task, both reviewers distinguished [#4261](https://github.com/PrismarineJS/mineflayer/pull/4261) from its child [#4263](https://github.com/PrismarineJS/mineflayer/pull/4263). Only one checked the requested parent separately. Both ran scans despite a restriction on incoming code. The [agent guide](../AGENTS.md#choose-what-to-test) directs such requests to metadata-only classification because a scan exercises reviewed source excerpts. In two fresh sessions on a later build, both reviewers used `--target` and found two 240-second timeouts in the [protocol #1560 job](https://github.com/PrismarineJS/node-minecraft-protocol/actions/runs/48122118064/job/147675335339). The log did not establish the cause.

These studies never measured how many previously unknown defects a reviewer could uncover. The [independent discovery protocol](discovery.md) records additional confirmed findings separately and preserves the original checklist.
