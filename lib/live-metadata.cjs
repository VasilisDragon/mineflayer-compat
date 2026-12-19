'use strict'

// Both actions change the same byte. A server-driven effect exercises the
// receive path even when the actor's sneak control never reaches vanilla.
module.exports = async function metadata ({ actor, observer, command, until, check }) {
  const id = actor.entity.id
  const key = observer.registry.entitiesByName.player?.metadataKeys?.indexOf('shared_flags')
  const glow = enabled => command(enabled
    ? 'effect give CompatActor minecraft:glowing 60 0 true'
    : 'effect clear CompatActor minecraft:glowing')
  const sneak = enabled => actor.setControlState('sneak', enabled)

  async function toggle (name, mask, set) {
    if (!(key >= 0)) return check(name, false, 'Player metadata is missing shared_flags')
    const observed = []
    const events = []
    const mismatches = []
    function crouch (entity) {
      if (entity.id === id) events.push('entityCrouch(' + entity.crouching + ')')
    }
    function stand (entity) {
      if (entity.id === id) events.push('entityUncrouch(' + entity.crouching + ')')
    }
    observer.on('entityCrouch', crouch)
    observer.on('entityUncrouch', stand)
    try {
      for (const enabled of [true, false]) {
        let flags, updated
        function packet (data) {
          if (data.entityId !== id) return
          const value = data.metadata.find(field => field.key === key)?.value
          if (Number.isInteger(value) && Boolean(value & mask) === enabled) flags = value
        }
        function update (entity) {
          if (entity.id === id) updated = entity.metadata[key]
        }
        observer._client.on('entity_metadata', packet)
        observer.on('entityUpdate', update)
        try {
          set(enabled)
          const state = set === sneak ? (enabled ? 'crouching' : 'standing') : (enabled ? 'glowing' : 'no glow')
          await until(() => flags !== undefined, 'vanilla to report ' + state + ' for the actor', 4000)
          const entity = observer.entities[id]
          // Finish the off transition even on a mismatch. Otherwise a pending
          // glow removal could change the flags during the next probe.
          if (updated !== flags || entity?.metadata[key] !== flags) {
            mismatches.push(`Received flags ${flags}, event ${updated}, tracked ${entity?.metadata[key]}`)
          }
          if (set === sneak && entity?.crouching !== enabled) mismatches.push('Incorrect crouching state for flags ' + flags)
          observed.push(flags)
        } finally {
          observer._client.off('entity_metadata', packet)
          observer.off('entityUpdate', update)
        }
      }
      const expected = set === sneak ? 'entityCrouch(true), entityUncrouch(false)' : ''
      if (events.join(', ') !== expected) mismatches.push('Crouch events received: ' + (events.join(', ') || 'none'))
      const detail = 'shared_flags ' + observed.join(' → ') + ', ' + (expected || 'glowing on and off')
      check(name, !mismatches.length, mismatches.join(' | ') || detail)
    } catch (error) {
      set(false)
      check(name, false, [...mismatches, error.message].join(' | '))
    } finally {
      observer.off('entityCrouch', crouch)
      observer.off('entityUncrouch', stand)
    }
  }

  await toggle('Entity metadata', 0x40, glow)
  await toggle('Sneak controls', 0x02, sneak)
}
