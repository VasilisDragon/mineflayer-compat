'use strict'

const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { isDeepStrictEqual } = require('node:util')
const vm = require('node:vm')
const acorn = require('acorn')
const { ProtoDef, Compiler } = require('protodef')
const { versions } = require('./versions.cjs')

// ClientboundAnimatePacket and LivingEntity.swing use actions 0 and 3 on
// the reviewed 1.21.x and 26.1 servers. The packet ID changed after 1.21.4.
function legacy (version) {
  const id = version === '1.21.4' ? '03' : '02'
  return {
    name: 'animation',
    id: '0x' + id,
    bodies: [['container', [{ name: 'entityId', type: 'varint' }, { name: 'animation', type: 'u8' }]]],
    samples: [{ hex: id + '0700', action: 0 }, { hex: id + '0703', action: 3 }]
  }
}

const mapped = ['mapper', { type: 'varint', mappings: { 0: 'main_hand', 1: 'off_hand' } }]
const modern = {
  name: 'swing_animation',
  id: '0x7c',
  bodies: ['varint', mapped].map(hand => ['container', [
    { name: 'entityId', type: 'varint' },
    { name: 'hand', type: hand },
    { name: 'animationType', type: 'varint' },
    { name: 'duration', type: 'varint' }
  ]]),
  samples: [
    { hex: '7c0700010c', hand: 'main_hand', type: 'whack', duration: 12 },
    { hex: '7c07010208', hand: 'off_hand', type: 'stab', duration: 8 }
  ]
}

function packetTypes ({ name, id }, body) {
  const key = 'packet_' + name
  return {
    [key]: body,
    packet: ['container', [
      { name: 'name', type: ['mapper', { type: 'varint', mappings: { [id]: name } }] },
      { name: 'params', type: ['switch', { compareTo: 'name', fields: { [name]: key } }] }
    ]]
  }
}

function selectTypes (protocol, profile) {
  const { id, name, bodies } = profile
  const types = protocol?.play?.toClient?.types
  const body = bodies.find(body => isDeepStrictEqual(body, types?.['packet_' + name]))
  assert(body, `Missing or unreviewed packet_${name} definition`)

  // Project out unrelated routes and reject ambiguous IDs. ProtoDef generates
  // code, so pass only our local definitions after comparing them to the input.
  const route = structuredClone(types.packet)
  const map = route?.[1]?.[0]?.type?.[1]
  const params = route?.[1]?.[1]?.type?.[1]
  if (map?.mappings && params?.fields) {
    map.mappings = Object.fromEntries(Object.entries(map.mappings)
      .filter(([key, value]) => Number(key) === Number(id) || value === name))
    params.fields = { [name]: params.fields[name] }
  }
  const selected = packetTypes(profile, body)
  assert(isDeepStrictEqual(route, selected.packet), `Missing or unreviewed ${id} ${name} route`)
  return selected
}

// Reviewed excerpts from Mineflayer 4.39.1 and #4263 at 9257eb282d44.
const events = `const animationEvents = {
  0: 'entitySwingArm',
  1: 'entityHurt',
  2: 'entityWake',
  3: 'entityEat',
  4: 'entityCriticalEffect',
  5: 'entityMagicCriticalEffect'
}`
const swings = events.replace('entityEat', 'entitySwingArm')
const defaults = swings.replace('animationEvents', 'defaultAnimationEvents')
const perBot = `  const animationEvents = bot.supportFeature('doesntHaveOffHandSlot')
    ? { ...defaultAnimationEvents, 3: 'entityEat' }
    : defaultAnimationEvents`
const animation = `  bot._client.on('animation', (packet) => {
    // animation
    const entity = fetchEntity(packet.entityId)
    const eventName = animationEvents[packet.animation]
    if (eventName) bot.emit(eventName, entity)
  })`
const gated = animation.replace('const eventName = animationEvents', "const eventName = packet.animation === 3 && !bot.supportFeature('doesntHaveOffHandSlot') ? 'entitySwingArm' : animationEvents")
const versioned = animation.replace('const eventName = animationEvents', `const events = bot.protocolVersion >= 777 ? animationEventsWithoutSwings : animationEvents
    const eventName = events`)
const swing = `  bot._client.on('swing_animation', (packet) => { // 26.3+
    const entity = bot.entities[packet.entityId]
    if (entity) {
      bot.emit('entitySwingArm', entity, {
        hand: packet.hand === 0 ? 'main_hand' : 'off_hand',
        type: ['none', 'whack', 'stab'][packet.animationType],
        duration: packet.duration
      })
    }
  })`
const patched = swing.replace('packet.hand === 0', "(packet.hand === 0 || packet.hand === 'main_hand')")

// Match complete statements in the reviewed scopes. A comment, string or
// nested callback containing the same text is not a plugin registration.
function reviewedScript (source, profile) {
  const text = source?.replaceAll('\r\n', '\n') ?? ''
  let body
  try {
    body = acorn.parse(text, { ecmaVersion: 'latest' }).body
  } catch {
    throw Error('Invalid JavaScript in entities.js')
  }
  const excerpt = node => text.slice(node.start, node.end)
  function select (nodes, choices, label) {
    const match = nodes.length === 1 && excerpt(nodes[0])
    const reviewed = choices.find(choice => choice.trimStart() === match)
    assert(reviewed, `Expected one reviewed ${label} in entities.js`)
    return reviewed
  }

  const assignments = body.filter(s => s.expression?.type === 'AssignmentExpression' && excerpt(s.expression.left) === 'module.exports')
  select(assignments, ['module.exports = inject'], 'inject export')
  const functions = body.filter(s => s.type === 'FunctionDeclaration' && s.id.name === 'inject')
  const [inject] = functions
  assert(functions.length === 1 && !inject.generator && inject.params.length === 1 && inject.params[0].name === 'bot',
    'Expected one reviewed inject(bot) in entities.js')
  const plugin = inject.body.body
  const registrations = plugin.filter(s => s.expression?.type === 'CallExpression' && s.expression.arguments[0]?.value === profile.name)
  const choices = profile === modern ? [swing, patched] : [animation, gated, versioned]
  const listener = select(registrations, choices, profile.name + ' listener')
  if (profile === modern) return listener

  // All reviewed legacy protocols predate 777 and select animationEvents in #4263.
  const tables = statements => statements.filter(s => s.declarations?.some(d =>
    d.id.name === 'animationEvents' || d.id.name === 'defaultAnimationEvents'))
  const table = select(tables(body), [events, swings, defaults], 'animationEvents table')
  const overrides = tables(plugin)
  if (table === defaults) return [table, select(overrides, [perBot], 'per-bot animation table'), listener].join('\n')
  assert(!overrides.length, 'Unreviewed animation override')
  return [table, listener].join('\n')
}

function consumer (source, profile, protocolVersion, supportFeature) {
  // Only local constants can reach vm.
  const script = reviewedScript(source, profile)
  const entity = { id: 7 }
  const bot = { protocolVersion, supportFeature, _client: new EventEmitter(), entities: { 7: entity } }
  vm.runInNewContext(script, { bot, fetchEntity: id => bot.entities[id] }, { timeout: 1000 })
  return params => {
    const emitted = []
    bot.emit = (...args) => emitted.push(args)
    bot._client.emit(profile.name, params)
    assert.equal(emitted.length, 1, 'Expected a single event')
    const [event, target, payload] = emitted[0]
    assert.equal(target, entity, 'Wrong target entity')
    if (profile !== modern) {
      assert.equal(emitted[0].length, 2, 'Unexpected legacy event arguments')
      return { decoded: params.animation, event }
    }
    return { decoded: params.hand, event, hand: payload.hand, type: payload.type, duration: payload.duration }
  }
}

function checkSwing ({ protocol, source, version, supportFeature }) {
  try {
    const release = versions.get(version)
    assert(release, 'No reviewed swing check for this version')
    const profile = release.modern ? modern : legacy(version)
    const types = selectTypes(protocol, profile)
    const emit = consumer(source, profile, release.protocol, supportFeature)
    const interpreted = new ProtoDef()
    interpreted.addTypes(types)
    const compiler = new Compiler.ProtoDefCompiler()
    compiler.addTypesToCompile(types)
    const results = [interpreted, compiler.compileProtoDefSync()].map(codec => profile.samples.map(({ hex }) => {
      const body = Buffer.from(hex, 'hex')
      const { data, metadata } = codec.parsePacketBuffer('packet', body)
      assert.equal(data.name, profile.name)
      assert.equal(metadata.size, body.length, 'Incomplete swing packet consumption')
      assert.deepEqual(codec.createPacketBuffer('packet', data), body, 'Swing byte round trip failed')
      return emit(data.params)
    }))
    assert.deepEqual(results[0], results[1], 'Interpreted and compiled event results differ')
    const checks = [{
      name: 'Swing packets',
      status: 'pass',
      detail: `Interpreted and compiled ProtoDef agree on both synthetic ${profile.id} ${profile.name} round trips and events`
    }]
    for (const [i, result] of results[0].entries()) {
      const { decoded, event, hand, type, duration } = result
      const sample = profile.samples[i]
      const actual = release.modern ? `${event} with ${hand}, ${type}, duration ${duration}` : `${event}(entity)`
      const expected = release.modern
        ? `entitySwingArm with ${sample.hand}, ${sample.type}, duration ${sample.duration}`
        : 'entitySwingArm(entity)'
      const input = release.modern ? 'Hand' : 'Action'
      const want = sample.action ?? (types.packet_swing_animation === modern.bodies[0] ? i : sample.hand)
      assert.equal(decoded, want, `Unexpected decoded ${input.toLowerCase()}`)
      checks.push({
        name: i === 0 ? 'Main hand' : 'Off hand',
        status: actual === expected ? 'pass' : 'fail',
        detail: `${input} ${decoded} → ${actual}` + (actual === expected ? '' : `, expected ${expected}`)
      })
    }
    return checks
  } catch (error) {
    return [{ name: 'Swing packets', status: 'error', detail: error.message }]
  }
}

function demoSwing () {
  return [
    ['#4263 with its numeric pin', 0, swing],
    ['#4263 with #1358 mapped hands', 1, swing],
    ['Patched listener with #1358 mapped hands', 1, patched]
  ].map(([name, index, listener]) => {
    const source = `module.exports = inject\nfunction inject (bot) {\n${listener}\n}`
    const protocol = { play: { toClient: { types: packetTypes(modern, modern.bodies[index]) } } }
    return { name, checks: checkSwing({ protocol, source, version: '26.4' }) }
  })
}

module.exports = { checkSwing, demoSwing }
