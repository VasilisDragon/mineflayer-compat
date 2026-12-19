'use strict'

module.exports = async function interaction ({ actor, observer, command, readEntity, until, check }) {
  const chest = actor.entity.position.floored().offset(actor.entity.position.x >= observer.entity.position.x ? 2 : -2, 0, 0)
  const above = chest.offset(0, 1, 0)
  const seen = (pos, name) => [actor, observer].every(bot => bot.blockAt(pos)?.name === name)
  const set = (pos, name) => command(`setblock ${pos.x} ${pos.y} ${pos.z} minecraft:${name}`)
  const remote = () => observer.entities[actor.entity.id]
  const stand = () => actor.setControlState('sneak', false)

  async function transfer () {
    const block = actor.blockAt(chest)
    const dirt = actor.registry.itemsByName.dirt.id
    const count = items => items.length === 1 && items[0].name === 'dirt' ? items[0].count : 0
    const open = async () => {
      let timer
      try {
        const timeout = new Promise((resolve, reject) => {
          timer = setTimeout(() => reject(Error('Chest did not open')), 5000)
        })
        return await Promise.race([actor.openContainer(block), timeout])
      } finally {
        clearTimeout(timer)
      }
    }
    try {
      // Reopen immediately. The next window must show the transfer even if
      // the first window was updated from a local click prediction.
      const first = await open()
      await first.deposit(dirt, null, 2)
      await first.close()
      const next = await open()
      const stored = count(next.containerItems())
      const carried = count(next.items())
      if (first.id === next.id || stored !== 2 || carried !== 2 || next.selectedItem) {
        throw Error(`Reopened window ${first.id} → ${next.id}, chest ${stored}, player ${carried}, expected two dirt each`)
      }
      await next.withdraw(dirt, null, 2)
      await next.close()
      const finalWindow = await open()
      if (finalWindow.id === next.id || finalWindow.containerItems().length || count(finalWindow.items()) !== 4 || finalWindow.selectedItem) {
        throw Error('Expected an empty chest and four dirt on the player after reopening')
      }
      await finalWindow.close()
    } catch (error) {
      return check('Chest transfer and reopen', false, error.message)
    } finally {
      if (actor.currentWindow) await actor.closeWindow(actor.currentWindow)
    }
    const raw = await readEntity('Inventory')
    const ok = !actor.currentWindow && !actor.inventory.selectedItem &&
      count(actor.inventory.slots.filter(Boolean)) === 4 && /^\[\{[^{}]*\}\]$/.test(raw) &&
      raw.includes('"minecraft:dirt"') && /\bcount:\s*4\b/.test(raw)
    check('Chest transfer and reopen', ok, ok
      ? 'Fresh chest windows showed 2 then 0 dirt, vanilla confirmed 4 on the player'
      : 'After withdrawal, client dirt ' + count(actor.inventory.items()) + ', vanilla ' + raw)
  }

  async function trial (name, mode) {
    await until(() => remote() && !remote().crouching && seen(above, 'air') && !actor.currentWindow,
      'standing with a clear chest', 3000)
    // Pre-aim at the exact point activateBlock uses. A turn can defer the
    // interaction until after the next physics tick sends the sneak state.
    await actor.lookAt(chest.offset(0.5, 1, 0.5), false)
    await actor.waitForTicks(2)
    const target = actor.blockAt(chest)
    const before = actor.heldItem?.count
    if (!seen(chest, 'chest') || actor.heldItem?.name !== 'dirt' || !before) throw Error('Expected a chest and held dirt')
    const writes = []
    const lids = [0]
    function lid (block, count) {
      // Vanilla periodically repeats the same viewer count.
      if (block.position.equals(chest) && count !== lids.at(-1)) lids.push(count)
    }
    const client = actor._client
    const write = client.write
    observer.on('chestLidMove', lid)
    client.write = function (packet, data) {
      if (packet === 'entity_action' && data.actionId === 'start_sneaking') writes.push('start_sneaking')
      if (packet === 'player_input' && data.inputs?.shift) writes.push('player_input(shift)')
      if (packet === 'block_place') writes.push(packet)
      return write.apply(this, arguments)
    }
    try {
      if (mode !== 'normal') actor.setControlState('sneak', true)
      if (mode === 'held') {
        try {
          await until(() => remote()?.crouching, 'observer to see crouching', 3000)
        } catch (error) {
          return check(name, false, error.message + ', activation not attempted')
        }
      }
      let window
      try {
        await actor.activateBlock(target)
        // A deferred sender can write the sneak key on the next physics tick.
        if (mode === 'immediate') await actor.waitForTicks(1)
        await until(() => actor.currentWindow || seen(above, 'dirt'), 'a chest window or placed dirt', 4000)
        window = actor.currentWindow
        if (window) {
          await until(() => lids.at(-1) === 1, 'the observer to see an open chest', 3000)
          await actor.closeWindow(window)
          await until(() => lids.at(-1) === 0 && !actor.currentWindow, 'the chest to close', 3000)
        } else {
          await until(() => actor.heldItem?.count === before - 1, 'the placed dirt to leave the hotbar', 3000)
        }
      } catch (error) {
        return check(name, false, (writes.join(' → ') || 'no interaction write') + ', ' + error.message)
      }
      const raw = await readEntity('Inventory')
      const count = Number(raw.match(/\bcount:\s*(\d+)/)?.[1])
      const synced = /^\[\{[^{}]*\}\]$/.test(raw) && raw.includes('"minecraft:dirt"') && /\bSlot:\s*0b\b/.test(raw) &&
        actor.heldItem?.name === 'dirt' && actor.heldItem.count === count
      const opened = window?.type === 'minecraft:generic_9x3' && !actor.currentWindow &&
        lids.join() === '0,1,0' && seen(above, 'air') && count === before
      const placed = !window && lids.length === 1 && seen(above, 'dirt') && count === before - 1
      const observed = window ? `${window.type}, lid ${lids.slice(1).join(' → ')}` : `above chest ${actor.blockAt(above)?.name} / ${observer.blockAt(above)?.name}`
      check(name, synced && (mode === 'normal' ? opened : placed),
        `${writes.join(' → ') || 'no interaction write'}, ${observed}, vanilla dirt ${before} → ${count}` + (synced ? '' : ', inventory mismatch'))
    } finally {
      client.write = write
      observer.off('chestLidMove', lid)
      stand()
      if (actor.currentWindow) await actor.closeWindow(actor.currentWindow)
      if (!seen(above, 'air')) set(above, 'air')
    }
  }

  stand()
  actor.setQuickBarSlot(0)
  await until(() => seen(chest, 'air') && seen(above, 'air'), 'clear chest site', 3000)
  try {
    set(chest, 'chest')
    command('item replace entity CompatActor hotbar.0 with minecraft:dirt 4')
    await until(() => seen(chest, 'chest') && actor.heldItem?.name === 'dirt' && actor.heldItem.count === 4,
      'chest and four held dirt', 3000)
    await trial('Chest open and close', 'normal')
    await trial('Immediate sneak placement', 'immediate')
    await trial('Held sneak placement', 'held')
    await until(() => remote() && !remote().crouching && seen(above, 'air') && !actor.currentWindow, 'standing after placement', 3000)
    command('item replace entity CompatActor hotbar.0 with minecraft:dirt 4')
    await until(() => actor.heldItem?.name === 'dirt' && actor.heldItem.count === 4, 'restocked dirt', 3000)
    await transfer()
  } finally {
    stand()
    command(`item replace block ${chest.x} ${chest.y} ${chest.z} container.0 with minecraft:air`)
    set(above, 'air')
    set(chest, 'air')
    command('clear CompatActor')
    await until(() => seen(chest, 'air') && seen(above, 'air') && remote() && !remote().crouching &&
      !actor.currentWindow && !actor.inventory.slots.some(Boolean), 'chest and inventory cleanup', 3000)
  }
}
