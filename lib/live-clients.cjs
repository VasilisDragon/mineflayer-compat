'use strict'

const { hash } = require('node:crypto')
const { once } = require('node:events')
const { readFileSync } = require('node:fs')
const { createRequire } = require('node:module')
const { join, resolve } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { parentPort, workerData } = require('node:worker_threads')
const { observeData } = require('./live-data.cjs')
const { liveVersions } = require('./versions.cjs')
const chunk = require('./live-chunk.cjs')
const movement = require('./live-movement.cjs')
const { speed } = require('./live-speed.cjs')
const metadata = require('./live-metadata.cjs')
const interaction = require('./live-interaction.cjs')
const equip = require('./live-equip.cjs')
const inventory = require('./live-inventory.cjs')
const { pluginBot, splitStack, inventoryPackages } = require('./installed.cjs')

const { version, mineflayer, minecraftData, speedOnly } = workerData
const { modern, protocol } = liveVersions.get(version)
const root = resolve(mineflayer)
const local = createRequire(join(root, 'package.json'))
const manifest = local('./package.json')
if (manifest.name !== 'mineflayer') throw new Error('Expected a Mineflayer package with installed dependencies.')
const dataSources = observeData(local, minecraftData)
const data = local('minecraft-data')(version)
if (data?.version.minecraftVersion !== version) throw new Error('No minecraft-data for ' + version)
const { createBot } = require(root)
const plugins = ['blocks', 'entities', 'physics', 'inventory', 'block_actions', 'chest', 'simple_inventory', 'generic_place', 'place_block']
const consumers = ['block', 'chunk', 'world', 'entity', 'physics', 'item', 'windows', 'registry']
parentPort.postMessage({
  sources: {
    Mineflayer: manifest.version + ' · ' + plugins.join(', ') + ' SHA-256 ' +
      hash('sha256', JSON.stringify(plugins.map(name => readFileSync(join(root, 'lib/plugins', name + '.js'), 'utf8')))),
    'Live consumers': consumers.map(name => name + '@' + local('prismarine-' + name + '/package.json').version).join(', '),
    ...(!speedOnly && version === '26.4' && { 'Inventory packages': inventoryPackages(createRequire(join(root, 'lib/plugins/inventory.js'))) }),
    'Physics entry SHA-256': hash('sha256', readFileSync(local.resolve('prismarine-physics'))),
    'minecraft-protocol': local('minecraft-protocol/package.json').version,
    'minecraft-data': minecraftData ? 'local override' : local('minecraft-data/package.json').version,
    'Protocol and registries SHA-256': hash('sha256', JSON.stringify([data.protocol, data.registries]))
  }
})

async function until (condition, description, timeout = 15000) {
  const deadline = Date.now() + timeout
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for ' + description)
    await delay(50)
  }
}

function check (name, ok, detail) {
  parentPort.postMessage({ check: { name, status: ok ? 'pass' : 'fail', detail } })
}

function command (text) {
  parentPort.postMessage({ command: text })
}

// Probes run serially so there is only one pending console read at a time.
async function readCommand (cmd) {
  const reply = once(parentPort, 'message', { signal: AbortSignal.timeout(5000) })
  command(cmd)
  try {
    return (await reply)[0]
  } catch (error) {
    if (error.name !== 'AbortError') throw error
    throw new Error('No vanilla readback for ' + cmd)
  }
}

const readEntity = field => readCommand('data get entity CompatActor ' + field)

async function joinServer (username, port) {
  const bot = createBot({ host: '127.0.0.1', port, version, auth: 'offline', username, logErrors: false })
  bot.on('error', error => { throw error })
  bot.on('kicked', reason => { throw new Error(username + ' kicked: ' + JSON.stringify(reason).slice(0, 200)) })
  bot.on('end', reason => { throw new Error(username + ' disconnected: ' + reason) })
  await once(bot, 'spawn')
  return bot
}

async function observeSwing (actor, observer, arm) {
  const name = modern ? 'swing_animation' : 'animation'
  const id = actor.entity.id
  let packet, raw
  const events = []
  function capture (data, meta, bytes) {
    if (meta.name !== name || data.entityId !== id) return
    packet = data
    raw = bytes.toString('hex')
  }
  function swing (entity, info) {
    if (entity.id === id) events.push('entitySwingArm' + (info?.hand ? '(' + info.hand + ')' : ''))
  }
  function eat (entity) {
    if (entity.id === id) events.push('entityEat')
  }
  observer._client.on('packet', capture)
  observer.on('entitySwingArm', swing)
  observer.on('entityEat', eat)
  actor.swingArm(arm)
  await actor.waitForTicks(12)
  observer._client.off('packet', capture)
  observer.off('entitySwingArm', swing)
  observer.off('entityEat', eat)
  const hand = arm === 'right' ? 'main_hand' : 'off_hand'
  const correctPacket = modern ? [0, hand].includes(packet?.hand) : packet?.animation === (arm === 'right' ? 0 : 3)
  const received = packet ? name + ' ' + (modern ? packet.hand : packet.animation) + ' (' + raw + ')' : 'no packet'
  const expected = modern ? 'entitySwingArm(' + hand + ')' : 'entitySwingArm'
  const correctEvent = events.length === 1 && events[0] === expected
  check(arm === 'right' ? 'Empty main-hand swing' : 'Empty off-hand swing', correctPacket && correctEvent,
    received + ' → ' + (events.join(', ') || 'no event') + (correctEvent ? '' : ', expected ' + expected))
}

async function play () {
  const [port] = await once(parentPort, 'message')
  const actor = await joinServer('CompatActor', port)
  parentPort.postMessage({ sources: dataSources(version) })
  if (actor.protocolVersion !== protocol) throw Error('Unexpected actor protocol ' + actor.protocolVersion)
  const context = { actor, until, check, command, readEntity, readCommand, delay }
  if (!speedOnly) await gameplay(context, port)
  await speed(context)
  parentPort.postMessage({ done: true })
}

async function gameplay (context, port) {
  const { actor } = context
  const observer = await joinServer('CompatObserver', port)
  context.observer = observer
  await until(() => observer.entities[actor.entity.id] && actor.entities[observer.entity.id], 'mutual player tracking')
  check('Spawn and tracking', actor.protocolVersion === protocol && observer.protocolVersion === protocol,
    'Actor and observer joined on protocol ' + actor.protocolVersion)
  await chunk(context)
  await observeSwing(actor, observer, 'right')
  // On 26.4 the server chooses the hand for an empty punch.
  if (!modern) await observeSwing(actor, observer, 'left')
  await movement(context)
  await metadata(context)
  await interaction(context)
  await equip(context)
  await inventory(context)
  if (version === '26.4') {
    // Isolate the synthetic slot update from the connected player's inventory.
    const bot = pluginBot(Object.create(actor.registry))
    local('./lib/plugins/inventory.js')(bot, {})
    parentPort.postMessage({ check: splitStack(bot) })
  }
}

play().catch(error => parentPort.postMessage({ error: error.message }))
