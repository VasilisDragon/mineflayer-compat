# Reviewing a version update

A maintainer needs to know which changes belong together, what a bot does differently and what remains uncertain. The same release can touch several repositories. Work from the behavior a user should see and keep the exact revisions with the observations.

## Working today

1. [Scan a version or a target PR](examples/requests.md#one-request). Compare the bot's current loader pin, the proposed loader and its data revision. Use `classify` for metadata only. Confirm the scope before drawing conclusions about related PRs.
2. Check static test selection and [compare actual Mocha runs](examples/requests.md#compare-actual-mocha-runs) when available. A green job alone cannot identify the tests it ran.
3. Use [synthetic checks](README.md#check-a-mineflayer-checkout) to narrow the difference. A [trusted installed app](README.md#test-a-trusted-installation) can load different package copies. Verify gameplay separately on [vanilla](README.md#verify-on-vanilla).
4. [Compare matching suites](examples/automation.md) and inspect the actual changes, including failures present on both sides. The [local loop](examples/loop/README.md) replays a proposed edit in a fresh copy before testing compatible combinations.
5. Share the observed behavior, revisions, unresolved questions and [scoped credit line](README.md#sharing-results). Leave priorities and merge decisions with maintainers.

The [saved 26.4 example](examples/README.md) and [integration report](reports/26.4/README.md) show different stages of the checks. A maintainer can also run a [manual comparison on a fork](examples/actions/README.md). No upstream workflow changes are required.

## What to measure next

The [model trials](docs/model-evaluation.md) measured how well readers used reports. A full score on known questions leaves room for other findings. The [independent assessment](docs/discovery.md) records those separately.

For a maintainer trial, choose a real update before reviewing its outcome. Give independent reviewers the same task, revisions and time budget. Compare ordinary review with a review assisted by these reports. Record which findings another person could reproduce, false alarms, unresolved questions, minutes spent checking claims and whether the evidence changed the next action. Keep setup failures in the results.

Review time saved and the value of grouping reports by issue across repositories remain open questions. Current grouping follows selected PR relationships, matching job errors and named checks. It cannot deduce every related issue, certify release readiness or determine which architecture to adopt.
