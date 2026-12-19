'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { speed, checkNames } = require('../lib/live-speed.cjs')

// Synthetic observations. Deliberately vary the server, packet and first tick
// independently so one correct signal cannot mask a broken one.
async function replay (legacy, change = () => {}) {
  const key = legacy ? 'minecraft:generic.movement_speed' : 'minecraft:movement_speed'
  const speedId = legacy ? '91aeaa56-376b-4498-935b-2f7f68070635' : 'minecraft:effect.speed'
  const sprintId = legacy ? '662a6b8d-da3e-4c1c-8813-96ea6097278d' : 'minecraft:sprinting'
  const actor = new EventEmitter()
  actor._client = new EventEmitter()
  // A consumer may edit the decoded packet. The probe must see its original form.
  actor._client.on('entity_update_attributes', () => step.consume?.())
  actor.protocolVersion = legacy ? 765 : 769
  actor.physics = { movementSpeedAttribute: key }
  const position = { x: 8.5, y: 66, z: 8.5, clone () { return { ...this } } }
  actor.entity = { id: 1, position, onGround: true, velocity: { x: 0, z: 0 } }
  let base, effect, sprint, step
  actor.waitForTicks = async () => {}
  actor.clearControlStates = () => { sprint = false }
  actor.setControlState = (control, state) => {
    if (control === 'sprint') sprint = state
    if (control !== 'forward' || !state) return
    if (step.late) step.deliver()
    position.z += step.distance
    actor.emit('physicsTick')
    if (step.release) step.release()
    position.z += 1 // A second tick before the promise continuation.
    actor.emit('physicsTick')
  }
  const checks = {}
  await speed({
    actor,
    until: ready => assert.ok(ready()),
    check: (name, ok) => { checks[name] = ok },
    command (cmd) {
      if (cmd.includes(' base set ')) base = Number(cmd.split(' ').at(-1))
      if (cmd.startsWith('effect ')) effect = cmd.startsWith('effect give')
      if (cmd.startsWith('tp ')) position.z = 8.5
    },
    readCommand () {
      const modifiers = []
      if (sprint || effect) modifiers.push({ uuid: sprint ? sprintId : speedId, amount: sprint ? 0.3 : 1, operation: 2 })
      const prop = { [legacy ? 'name' : 'key']: key, value: base, modifiers }
      const server = sprint ? 0.26 : effect ? 0.2 : base
      step = { server, distance: server * 0.98, prop, attributes: { [key]: prop }, sprint, effect }
      change(step)
      step.deliver = () => {
        actor.entity.attributes = step.attributes
        actor._client.emit('entity_update_attributes', { entityId: 1, properties: [prop] })
      }
      if (!step.late) step.deliver()
      return step.server
    }
  })
  assert.equal(actor._client.listenerCount('entity_update_attributes'), 1)
  assert.deepEqual(Object.keys(checks).sort(), [...checkNames].sort())
  return checkNames.filter(name => !checks[name])
}

test('speed checks accept both attribute formats and sample only the first tick', async () => {
  for (const legacy of [true, false]) assert.deepEqual(await replay(legacy), [])
})

test('speed checks distinguish broken storage, duplicate modifiers and double sprint', async () => {
  const failures = await replay(false, step => {
    if (step.effect) {
      step.attributes.undefined = step.prop
      step.prop.modifiers.push(step.prop.modifiers[0])
      step.consume = () => step.prop.modifiers.pop()
    }
    if (step.sprint) step.distance = 0.33124
  })
  assert.deepEqual(failures, ['Movement attribute', 'Speed V', 'Sprint speed'])
})

test('a late sprint packet counts for the first tick even if released immediately after it', async () => {
  const failures = await replay(false, step => {
    if (!step.sprint) return
    step.late = true
    step.release = () => {
      step.prop.modifiers = []
      step.deliver()
    }
  })
  assert.deepEqual(failures, [])
})

test('a nominal sprint distance fails when vanilla never started sprinting', async () => {
  const failures = await replay(false, step => {
    if (!step.sprint) return
    step.server = 0.2
    step.prop.modifiers = []
  })
  assert.deepEqual(failures, ['Sprint speed'])
})
