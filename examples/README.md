# What changed on vanilla?

## A version update example

[Loader #476](https://github.com/PrismarineJS/node-minecraft-data/pull/476) points to **data #1359**. With the same Mineflayer build, both the [bot’s pinned installation](live/pinned-26.4.json) and the [intended pair](live/loader-476-data-1359-26.4.json) passed **13/13** on vanilla 26.4.

To find out whether the exact revision mattered, we kept loader #476 and deliberately replaced its data with [parent #1358](live/loader-476-parent-1358-26.4.json). That control passed **11/13**. A main-hand animation appeared as off-hand. Vanilla kept a potion in slot 0 while the client reported slot 9.

Replay the two comparisons after installation. Expect exit 1 because the example includes the failing control. The [matrix](review.json) supplies the labels and revisions used in the report.

```sh
npm run review:demo
```

### Vanilla 26.4 demo inputs

All three saved runs used Java Edition protocol 778, [Mineflayer #4263 at 9257eb2](https://github.com/PrismarineJS/mineflayer/tree/9257eb282d4429ff700a9f00d3a943a5549cf079) and its installed [VolmitSoftware/node-minecraft-protocol at 28a372c](https://github.com/VolmitSoftware/node-minecraft-protocol/tree/28a372c855c6f7d7b246bf0e38af41f3a89ca765). Vanilla server SHA-1 was `61082a6d523bb729ae1e775a0c3c74bdee576c27`.

| Run | node-minecraft-data loader | minecraft-data | Protocol + registries SHA-256 prefix |
| --- | --- | --- | --- |
| Pinned, 13/13 | [VolmitSoftware e8c58c8](https://github.com/VolmitSoftware/node-minecraft-data/tree/e8c58c85d54b281bf0d93a18a27b38bf659a9d5f) | [#1359 a2dc0ae](https://github.com/PrismarineJS/minecraft-data/tree/a2dc0aedf163d9aa386d9acc1b8d5ff3448113f8), bundled | `50ebc699dcde` |
| Deliberate parent substitution, 11/13 | [#476 178cb46](https://github.com/PrismarineJS/node-minecraft-data/tree/178cb46648cf6618bf7c6fe0d89483d893059de3) | [#1358 0ef6b67](https://github.com/PrismarineJS/minecraft-data/tree/0ef6b67ee5347982fdbdcf8dd840fa475859ac0d) | `5c7804e33199` |
| [Loader's intended dependency, 13/13](live/loader-476-data-1359-26.4.json) | #476 `178cb46` | #1359 `a2dc0ae` | `50ebc699dcde` |

The [three-way example](requests.md#replay-the-example-offline) holds the proposed loader fixed for the second comparison.

For pinned, keep Mineflayer’s bundled dependency. For the diagnostic control, put the #1358 tree under #476’s `minecraft-data/`, run `node bin/generate_data.js` from the loader root and pass that root to `live --minecraft-data`. For the intended pair, repeat with #1359. The locally generated loaders replaced every bare `minecraft-data` import, including those in Mineflayer, minecraft-protocol and prismarine-registry. No run applied a local swing or registry patch.

For a fresh run with Java 25, supply an installed Mineflayer checkout, the selected loader and your own server files. Keep the reports even when a check exits 1. Adjust these paths for your installation.

```sh
node bin/mineflayer-compat.cjs live --version 26.4 --mineflayer ../mineflayer --server-jar ../server.jar --eula-file ../eula.txt --format json > base.json
node bin/mineflayer-compat.cjs live --version 26.4 --mineflayer ../mineflayer --server-jar ../server.jar --eula-file ../eula.txt --minecraft-data ../node-minecraft-data --format json > candidate.json
node bin/mineflayer-compat.cjs review --base base.json --candidate candidate.json
```

The [offline viewer](../docs/index.html) shows all three runs and offers the original JSON for each. The [project plan](../PLAN.md) explains how to try this on a future release.
