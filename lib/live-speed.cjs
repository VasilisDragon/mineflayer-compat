'use strict'

const trials = [
  { name: 'Default walk', base: 0.1 },
  { name: 'Fast walk', base: 0.2 },
  { name: 'Slow walk', base: 0.05 },
  { name: 'Speed V', base: 0.1, effect: true },
  { name: 'Sprint speed', base: 0.2, sprint: true },
  { name: 'Walk after sprint', base: 0.2 }
]
const checkNames = ['Movement attribute', ...trials.map(t => t.name)]

// Ignore accumulated velocity. A busy bot can run several ticks before an
// awaiting promise resumes, so capture and release forward inside the event.
function firstStep (actor, sample) {
  const start = actor.entity.position.clone()
  return new Promise(resolve => {
    actor.once('physicsTick', () => {
      const { x, z } = actor.entity.position
      const distance = Math.hypot(x - start.x, z - start.z)
      sample(distance)
      actor.clearControlStates()
      resolve()
    })
    actor.setControlState('forward', true)
  })
}

const close = (a, b) => Math.abs(a - b) < 1e-5

function checkStep ({ name, base, sprint, effect }, serverSpeed, distance, packet, protocol, check) {
  // One straight forward tick from rest on stone has a 0.98 input factor.
  const target = base * (sprint ? 1.3 : effect ? 2 : 1)
  const expected = serverSpeed * 0.98
  // Java 1.21 replaced the UUIDs with resource locations.
  const speedId = protocol < 767 ? '91aeaa56-376b-4498-935b-2f7f68070635' : 'minecraft:effect.speed'
  const sprintId = protocol < 767 ? '662a6b8d-da3e-4c1c-8813-96ea6097278d' : 'minecraft:sprinting'
  const id = sprint ? sprintId : effect ? speedId : null
  const mods = packet?.modifiers ?? []
  const modifierOK = id
    ? mods.length === 1 && mods[0].uuid === id && mods[0].operation === 2 && close(mods[0].amount, sprint ? 0.3 : 1)
    : mods.length === 0
  // Vanilla can omit the initial update if the default was already in effect.
  const baseOK = packet ? close(packet.value, base) : name === 'Default walk'
  const ok = baseOK && modifierOK && close(serverSpeed, target) && close(distance, expected)
  const detail = `Base ${base}, vanilla ${serverSpeed.toFixed(5)} (target ${target.toFixed(5)}), first tick ${distance.toFixed(5)} blocks (expected ${expected.toFixed(5)})`
  const observed = mods.map(m => `${m.uuid} (amount ${m.amount}, op ${m.operation})`).join(', ')
  check(name, ok, detail + (baseOK ? '' : ', packet base ' + (packet?.value ?? 'missing')) +
    (observed || id ? ', received ' + (observed || 'no modifiers') : '') +
    (modifierOK ? '' : ', expected ' + (id || 'no modifiers')))
}

async function speed ({ actor, command, readCommand, until, check }) {
  const resource = actor.protocolVersion <= 767 ? 'minecraft:generic.movement_speed' : 'minecraft:movement_speed'
  const attribute = 'attribute CompatActor ' + resource
  // Snapshot the decoded field before a consumer can edit its modifiers.
  let latest, stored, undefinedAt
  function observe (packet) {
    if (packet.entityId !== actor.entity.id) return
    for (const prop of packet.properties) {
      if (/(^|[.:])movement_speed$/.test(prop.key ?? prop.name)) latest = structuredClone(prop)
    }
  }
  actor._client.prependListener('entity_update_attributes', observe)
  try {
    actor.clearControlStates()
    command('forceload add 8 8')
    command('fill 1 65 1 15 65 15 minecraft:stone')
    for (const trial of trials) {
      command('effect clear CompatActor')
      command(attribute + ' base set ' + trial.base)
      if (trial.effect) command('effect give CompatActor minecraft:speed 60 4 true')
      command('tp CompatActor 8.5 66 8.5 0 0')
      await actor.waitForTicks(5)
      await until(() => {
        const { onGround, position, velocity } = actor.entity
        return onGround && close(position.x, 8.5) && close(position.y, 66) && close(position.z, 8.5) &&
          close(velocity.x, 0) && close(velocity.z, 0)
      }, 'stationary player on the speed course', 5000)
      if (trial.sprint) actor.setControlState('sprint', true)
      // Let vanilla process the sprint transition and send its modifier before moving.
      await actor.waitForTicks(6)
      const serverSpeed = await readCommand(attribute + ' get')
      if (!Number.isFinite(serverSpeed)) throw Error('Invalid vanilla speed readback')
      await actor.waitForTicks(2)
      // A packet can arrive right up to this tick. Releasing sprint may
      // immediately replace it again, so sample both signals in the callback.
      await firstStep(actor, distance => {
        checkStep(trial, serverSpeed, distance, latest, actor.protocolVersion, check)
        const attrs = actor.entity.attributes ?? {}
        if (Object.hasOwn(attrs, 'undefined')) undefinedAt ??= trial.name
        if (trial.name !== 'Fast walk' || latest?.value !== trial.base || latest.modifiers.length) return
        const key = latest.key ?? latest.name
        const lookup = actor.physics.movementSpeedAttribute
        const field = latest.key == null ? 'name' : 'key'
        const found = [...new Set([key, lookup])].filter(k => k && attrs[k]?.value === trial.base)
        stored = {
          ok: found.length > 0,
          detail: `${field}=${key}, stored ${trial.base} under ${found.join(' and ') || 'neither key'}, physics reads ${lookup}`
        }
      })
      await actor.waitForTicks(10)
    }
    const detail = stored?.detail ?? 'No unmodified 0.2 movement attribute received for fast walk'
    check(checkNames[0], !!stored?.ok && !undefinedAt, detail + (undefinedAt ? ', found undefined key during ' + undefinedAt : ''))
  } finally {
    actor._client.off('entity_update_attributes', observe)
    actor.clearControlStates()
  }
}

module.exports = { speed, checkNames }
