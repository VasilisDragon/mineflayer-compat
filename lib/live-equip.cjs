'use strict'

module.exports = async function equip ({ actor, observer, command, readEntity, until, check }) {
  const offset = actor.entity.position.x < observer.entity.position.x ? -2 : 2
  const target = actor.entity.position.floored().offset(offset, 0, 0)
  const ground = actor.blockAt(target.offset(0, -1, 0))
  const bothSee = name => [actor, observer].every(bot => bot.blockAt(target)?.name === name)
  const empty = () => !actor.inventory.selectedItem && !actor.inventory.slots.some(Boolean)

  function equipped (slot, stone) {
    const slots = actor.inventory.slots
    const name = slot === 0 ? 'dirt' : 'stone'
    return actor.quickBarSlot === slot && actor.heldItem?.name === name &&
      observer.entities[actor.entity.id]?.heldItem?.name === name &&
      slots[36]?.name === 'dirt' && slots[36].count === 3 &&
      slots[38]?.name === 'stone' && slots[38].count === stone && slots.filter(Boolean).length === 2
  }

  function hasStacks (raw, stone) {
    const entries = raw.match(/\{[^{}]*\}/g) ?? []
    const has = (slot, name, count) => entries.some(entry =>
      entry.match(/\bSlot:\s*(\d+)b\b/)?.[1] === String(slot) &&
      entry.includes('"minecraft:' + name + '"') && Number(entry.match(/\bcount:\s*(\d+)/)?.[1]) === count)
    return entries.length === 2 && has(0, 'dirt', 3) && has(2, 'stone', stone)
  }

  if (!empty() || !bothSee('air') || !['grass_block', 'dirt'].includes(ground?.name)) {
    throw Error('Equip setup requires an empty inventory and clear ground beside the actor')
  }
  try {
    actor.setQuickBarSlot(0)
    command('item replace entity CompatActor hotbar.0 with minecraft:dirt 3')
    command('item replace entity CompatActor hotbar.2 with minecraft:stone 2')
    if (!hasStacks(await readEntity('Inventory'), 2)) throw Error('Vanilla did not provision both hotbar stacks')
    try {
      await until(() => equipped(0, 2), 'both bots to see dirt equipped', 3000)
      // Aim at the face before switching slots so turning cannot mask a late equip.
      const up = target.minus(ground.position)
      await actor.lookAt(target.offset(0.5, 0, 0.5), false)
      await actor.equip(actor.inventory.slots[38], 'hand')
      await actor.placeBlock(ground, up)
      await until(() => bothSee('stone') && equipped(2, 1), 'stone placed and held on both clients', 3000)
    } catch (error) {
      return check('Equip and place', false, error.message + ', vanilla inventory ' + await readEntity('Inventory'))
    }
    const raw = await readEntity('Inventory')
    const ok = hasStacks(raw, 1)
    check('Equip and place', ok, ok
      ? 'Both bots saw stone placed after switching slots 0 → 2. Client and vanilla kept dirt ×3 and reduced stone ×2 → ×1'
      : 'Expected dirt ×3 and stone ×1, vanilla inventory ' + raw)
  } finally {
    actor.setQuickBarSlot(0)
    command('clear CompatActor')
    command(`setblock ${target.x} ${target.y} ${target.z} minecraft:air`)
    await until(() => bothSee('air') && empty() && !actor.heldItem && actor.quickBarSlot === 0, 'empty hotbar and cleared placement', 3000)
  }
}
