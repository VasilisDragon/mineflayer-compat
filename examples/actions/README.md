# Compare two minecraft-data revisions on a fork

Copy [review.yml](review.yml) to `.github/workflows/review.yml` on the default branch of your own CLI repository. From **Actions → Compare Minecraft data → Run workflow**, select that branch and a Java version. Enter positive PR numbers without `#` or full 40-character commit SHAs from the indicated PrismarineJS repositories. Leave the loader blank for the CLI's locked npm version.

The job resolves PR heads once, holds Mineflayer and the loader fixed and changes only minecraft-data. It checks synthetic packets with the CLI's reviewed code and pinned consumers. It never checks out a supplied revision, starts a server or posts to a PR. Public GitHub lookups need no extra token. Use SHAs to rerun exact revisions or avoid PR lookup rate limits.

Read the job summary or download the artifact and open `reports/index.html`. The artifact includes both check results and the review files when available. Each check can return 1 for a mismatch. The job follows the review verdict, so an existing or fixed failure can pass. New failures exit 1. Incomplete checks or missing reports exit 2. A failed lookup leaves the reason in `status.md`.
