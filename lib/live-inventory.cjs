'use strict'

// These vanilla inventories have a single ordinary stack, or none. Use the
// server's slot numbering (hotbar 1) independently of the client's slot 37.
async function sync ({ actor, command, readEntity, check, until }) {
  const { inventory } = actor
  const results = []
  for (const count of [3, 5, 0]) {
    command('item replace entity CompatActor hotbar.1 with minecraft:' + (count ? 'stone ' + count : 'air'))
    const raw = await readEntity('Inventory')
    const server = count
      ? /^\[\{[^{}]*\}\]$/.test(raw) && /\bSlot:\s*1b\b/.test(raw) && raw.includes('"minecraft:stone"') &&
        Number(raw.match(/\bcount:\s*(\d+)/)?.[1]) === count
      : raw === '[]'
    const synced = () => {
      const item = inventory.slots[37]
      return !inventory.selectedItem && (count
        ? item?.name === 'stone' && item.count === count && inventory.slots.filter(Boolean).length === 1
        : !inventory.slots.some(Boolean))
    }
    try {
      await until(synced, 'hotbar update', 3000)
    } catch (err) {
      results.push(err.message + ', client ' + (inventory.slots[37]?.count ?? 'empty') + ', vanilla ' + raw)
      continue
    }
    if (!server) results.push('Expected count ' + count + ', vanilla ' + raw)
  }
  check('Inventory synchronization', !results.length, results.join(' | ') || 'Client slot 37 and vanilla slot 1 agreed on stone ×3 → ×5 → empty')
}

module.exports = async function inventory (context) {
  const { actor, command, readEntity, check, until } = context
  await sync(context)
  command('item replace entity CompatActor hotbar.0 with minecraft:potion[minecraft:potion_contents={potion:"minecraft:water"}]')
  await until(() => actor.inventory.slots[36]?.name === 'potion', 'water potion in first hotbar slot')
  let error
  try {
    await actor.clickWindow(36, 0, 1)
  } catch (err) {
    error = err.message
  }
  // Get a later reply on this connection before asking the console for the
  // inventory. clickWindow may resolve on prediction alone.
  await actor.tabComplete('/hel', true, false)
  const raw = await readEntity('Inventory')
  const items = actor.inventory.slots
  const slot = items.findIndex(i => i?.name === 'potion')
  const ok = !error && slot === 9 && items.filter(Boolean).length === 1 && items[9].count === 1 && !actor.inventory.selectedItem
  const slots = Array.from(raw.matchAll(/\bSlot:\s*(\d+)b\b/g), match => match[1])
  const moved = slots.length === 1 && slots[0] === '9' && raw.includes('"minecraft:potion"') &&
    raw.includes('"minecraft:water"') && /\bcount:\s*1\b/.test(raw)
  check('Water potion shift-click', ok && moved,
    (error ? error + ', ' : '') + 'client slot ' + (slot < 0 ? 'missing' : slot) + ', vanilla slot ' +
    (slots.join(', ') || 'missing') + ' (expected 9)' + (!moved && slots[0] === '9' ? ', vanilla ' + raw : ''))
}
