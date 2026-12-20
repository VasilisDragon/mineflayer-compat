'use strict'

const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { createRequire } = require('node:module')
const { join } = require('node:path')
const { Worker, parentPort, workerData } = require('node:worker_threads')
const { versions } = require('./versions.cjs')

const installedMode = 'Installed Mineflayer · pinned and installed consumers · synthetic packets'
const installedSuite = 'installed-v1'

// Give the installed plugins their normal registry and event interfaces without
// connecting a client. Keep synthetic clicks out of any connected bot's window.
function pluginBot (registry) {
  return Object.assign(new EventEmitter(), {
    _client: new EventEmitter(),
    version: registry.version.minecraftVersion,
    protocolVersion: registry.version.version,
    supportFeature: registry.supportFeature,
    registry
  })
}

function splitStack (bot) {
  const result = { name: 'Split-stack components', status: 'pass', detail: 'Synthetic set_slot and three right clicks · ' }
  try {
    const { inventory } = bot
    const item = {
      itemId: bot.registry.itemsByName.stone.id,
      itemCount: 4,
      components: [{ type: 'dispense_behavior', data: { type: 'string', value: 'pack:custom' } }],
      removeComponents: [{ type: 'lore' }]
    }
    bot._client.emit('set_slot', { windowId: 0, stateId: 1, slot: 9, item })
    const click = slot => inventory.acceptClick({ slot, item: inventory.slots[slot], mouseButton: 1, mode: 0 })
    const component = stack => stack?.components?.find(c => c.type === 'dispense_behavior')?.data
    const value = stack => component(stack)?.value
    function checkStacks (expectedCursor) {
      const stacks = [inventory.slots[9], inventory.slots[10], inventory.selectedItem]
      assert.deepEqual(stacks.map(s => s?.count), [2, 1, 1], 'Expected 2/1/1 items after splitting')
      assert.deepEqual(stacks.map(value), ['pack:custom', 'pack:custom', expectedCursor], 'Wrong component on split stack or cursor')
      for (const stack of stacks) {
        assert.deepEqual(stack.removedComponents, [{ type: 'lore' }], 'Lost removed component on split')
      }
      assert.equal(new Set(stacks.map(component)).size, stacks.length, 'Split stacks share added component data')
      assert.equal(new Set(stacks.map(s => s.removedComponents[0])).size, stacks.length, 'Split stacks share a removed component')
    }
    click(9)
    click(10)
    checkStacks('pack:custom')
    component(inventory.slots[10]).value = 'pack:other'
    click(10)
    assert(inventory.selectedItem, 'Expected modified stack on cursor, got empty cursor')
    checkStacks('pack:other')
    result.detail += '2/1/1 items, independent patches, modified stack on cursor'
  } catch (err) {
    result.status = 'fail'
    result.detail += err.message.split('\n')[0]
  }
  return result
}

const pkg = (local, name) => name + '@' + local(name + '/package.json').version

function inventoryPackages (plugins) {
  const windows = createRequire(plugins.resolve('prismarine-windows'))
  return pkg(plugins, 'prismarine-item') + ', ' + pkg(plugins, 'prismarine-windows') + ' → ' + pkg(windows, 'prismarine-item')
}

// Resolution is diagnostic. Plugins that reuse bot.registry can work even
// when the registry reachable from their own package would fail to load.
function registryPath (plugins, ...names) {
  let local = plugins
  const path = []
  for (const name of [...names, 'prismarine-registry', 'minecraft-data']) {
    try {
      path.push(pkg(local, name))
      if (name !== 'minecraft-data') local = createRequire(local.resolve(name))
    } catch {
      path.push(name + ' unresolved')
      break
    }
  }
  return path.join(' → ')
}

function probe ({ root, version }) {
  const loader = createRequire(join(root, 'lib/loader.js'))
  const plugins = createRequire(join(root, 'lib/plugins/inventory.js'))
  const registry = createRequire(loader.resolve('prismarine-registry'))
  const consumers = [
    pkg(loader, 'prismarine-registry') + ' → ' + pkg(registry, 'minecraft-data'),
    registryPath(plugins, 'prismarine-block', 'prismarine-chat'), registryPath(plugins, 'prismarine-entity'),
    inventoryPackages(plugins)
  ].join(', ')
  const checks = []
  let stage = 'prismarine-registry'
  try {
    const data = loader('prismarine-registry')(version)
    const protocol = versions.get(version).protocol
    assert(data?.version?.minecraftVersion === version && data.version.type === 'pc' && data.version.version === protocol,
      'Expected Java ' + version + ' protocol ' + protocol)
    const bot = pluginBot(data)
    for (stage of ['blocks', 'entities', 'inventory']) plugins('./' + stage + '.js')(bot, {})
    checks.push({ name: 'Installed registry', status: 'pass', detail: 'Java ' + version + ' protocol ' + protocol + ' · blocks, entities and inventory initialized' })
    if (version === '26.4') checks.push(splitStack(bot))
  } catch (err) {
    const status = ['MODULE_NOT_FOUND', 'ERR_MODULE_NOT_FOUND', 'ERR_PACKAGE_PATH_NOT_EXPORTED'].includes(err.code) ? 'error' : 'fail'
    checks.push({ name: 'Installed registry', status, detail: stage + ' · ' + err.message.split('\n')[0] })
    if (version === '26.4') checks.push({ name: 'Split-stack components', status: 'skip', detail: 'Installed registry or plugin setup failed' })
  }
  return { consumers, checks }
}

// Isolate dependency caches and logs from the pinned checks and JSON output.
// A worker is not a security boundary. Only run trusted local installations.
async function runInstalled (root, version) {
  const worker = new Worker(__filename, { workerData: { root, version }, stdout: true, stderr: true })
  worker.stdout.resume()
  worker.stderr.resume()
  const { promise, resolve, reject } = Promise.withResolvers()
  const timeout = setTimeout(() => reject(Error('Installed checks timed out')), 30000)
  worker.once('message', resolve)
  worker.once('error', reject)
  worker.once('exit', code => reject(Error('Installed checks stopped with code ' + code)))
  try {
    return await promise
  } finally {
    clearTimeout(timeout)
    await worker.terminate()
  }
}

if (require.main === module && parentPort) parentPort.postMessage(probe(workerData))

module.exports = { installedMode, installedSuite, runInstalled, pluginBot, splitStack, inventoryPackages }
