# From a version update to a reviewable result

**The question for a reviewer** is whether a proposed combination of revisions changes how a real bot behaves. A new protocol number alone says little about opening a chest, interpreting a hand animation or moving an item.

## Working today

1. Select a trusted checkout or supply repository revisions for the offline checks. Keep the source hashes with the result.
2. Exercise the loader, registry, data consumers, packet codecs and bot listeners. The offline demo uses known inputs and synthetic packets.
3. For live verification, supply a trusted local installation and vanilla jar. The full suite uses a second client to observe the actor. The focused speed suite compares one bot's first step with the server's speed attribute.
4. Compare equivalent runs by check name. Keep existing failures visible and flag incomplete runs. Inspect the live data loaded by each consumer before assigning a cause.
5. Run [a review](examples/automation.md) to generate an offline report and export only the tasks that need investigation. An [optional manual workflow](examples/actions/README.md) compares two data revisions outside the upstream repositories.
6. Use the [local verification loop](examples/loop/README.md) to try edits in separate workspaces. Replay each patch and then compatible combinations. Inspect the remaining failures and decide whether any change should go upstream.

The [26.4 example](examples/README.md) compares a bot’s pinned dependencies with the intended update and a deliberately substituted parent. The viewer presents those saved observations. It does not run projects or upload data.

## First external trial

Ask one maintainer to pick a version update they already plan to review. Run it outside their repository, changing one input at a time. Return a short table of changed behavior with a command and the underlying observations. Record whether they could reproduce it and whether the result changed their next action.

## Possible integration after that trial

- Make the checkout comparison an optional job on a personal fork. Save a Markdown summary and the complete JSON pair. Keep local live tests for trusted revisions.
- Try one more release before expanding the matrix. Establish the expected packet and world behavior first. Include a deliberate failing control.
- If maintainers want the output, offer a caller-owned workflow with no merge, comment or release permissions. Keep the report advisory until repeated runs can distinguish environmental failures from behavior changes.

## Limits

The checker cannot establish full support for a Minecraft version, decide whether a change should merge, or cover all server implementations. Unknown inputs, missing prerequisites and incomplete runs require investigation. The local loop requires no repository write access or hosted service.
