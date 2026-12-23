# Compare two minecraft-data revisions on a fork

Copy [review.yml](review.yml) to `.github/workflows/review.yml` on your fork's default branch. Choose **Actions → Compare Minecraft data → Run workflow**. Select the default branch. The job skips other branches.

Choose the Java release and enter a positive PR number without `#` or a full 40-character commit SHA for each revision. All repositories below belong to PrismarineJS.

| Input | Source |
| --- | --- |
| `mineflayer` | `mineflayer` |
| `loader` | `node-minecraft-data` or blank for the CLI's locked npm package |
| `base`, `candidate` | Two `minecraft-data` revisions |

The job resolves each PR head once. Both synthetic checks use the same Mineflayer and loader revisions and the CLI's pinned consumers. Only the data revision varies. The workflow reads public files without checking out either supplied revision, starting a server or posting to a PR. Full SHAs avoid PR lookup rate limits and allow exact reruns.

Read the job summary or download `compatibility-<run ID>-<attempt>`. Open `reports/index.html` for the [review verdict](../automation.md#route-the-result). The artifact also keeps `base.json`, `candidate.json` and `status.md` when available.

An individual check can exit 1 while the job passes. Compare the three exit codes in `status.md`. Only a new failure makes the review exit 1. Incomplete checks, missing reports or a failed PR lookup exit 2. If the artifact is missing, check the workflow log.
