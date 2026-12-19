'use strict'

const assert = require('node:assert/strict')
const { hash } = require('node:crypto')
const { compileFunction } = require('node:vm')
const { createRequire } = require('node:module')
const { readFiles } = require('./sources.cjs')
const { versions } = require('./versions.cjs')
const installed = createRequire(require.resolve('minecraft-data'))

// Only reviewed CommonJS modules may run. A PR number by itself is never a
// trust decision. Only loader.js differs between npm 3.120.0 and PR #476.
const allowed = {
  'index.js': ['e32e94cb6975ec95d2824b54190269bba7d53894495986360c06d74ad8db88e3'],
  'lib/loader.js': ['ec70fab21808f12b0dce2b62c5d9032c97c55a8478e1739b59ee657fb52f1817', '72af45d8c5ce05ed4b99cd1c111744feff2de6b0fbfbefe8d76278d52784aa6d'],
  'lib/indexer.js': ['d627bee4078c7297ea53d754d457aefd9aca0ccf37255f0643ec25f9d1d684c5'],
  'lib/indexes.js': ['cc575d646fe275487e62ca426b9a70b7a1f5e1a0c8276e30e6892d599ee93194'],
  'lib/supportsFeature.js': ['8dc7f3b1fd6125ebd80fa355f00b09b91c2f34d5cc07d4834a1fa69cdb80f5ac']
}

async function reviewedLoader (src) {
  const files = await readFiles(src, Object.keys(allowed))
  const functions = {}
  for (const [file, code] of Object.entries(files)) {
    const text = code.replaceAll('\r\n', '\n')
    if (!allowed[file].includes(hash('sha256', text))) throw Error('Unreviewed node-minecraft-data module ' + file)
    functions[file] = compileFunction(text, ['module', 'require'], { filename: file })
  }

  // Inject the selected version into the loader's data table in memory.
  // The installed package supplies only unrelated schemas and Bedrock data.
  return (version, { data, features, versions }) => {
    function load (file, imports) {
      const mod = { exports: {} }
      functions[file](mod, key => {
        if (Object.hasOwn(imports, key)) return imports[key]
        if (key.startsWith('./minecraft-data/') && key.endsWith('.json')) return installed(key)
        if (key === '../minecraft-data/data/bedrock/common/features.json') return installed('./minecraft-data/data/bedrock/common/features.json')
        throw Error('Unsupported data loader import ' + key)
      })
      return mod.exports
    }
    const indexer = load('lib/indexer.js', {})
    const indexes = load('lib/indexes.js', { './indexer.js': indexer })
    return load('index.js', {
      './lib/indexer.js': indexer,
      './lib/loader': load('lib/loader.js', { './indexes.js': indexes }),
      './lib/supportsFeature': load('lib/supportsFeature.js', { '../minecraft-data/data/pc/common/features.json': features }),
      './minecraft-data/data/pc/common/protocolVersions.json': versions,
      './minecraft-data/data/pc/common/versions.json': [version],
      './data.js': { pc: { [version]: data } }
    })
  }
}

function probe (name, fn) {
  try {
    return { name, status: 'pass', detail: fn() }
  } catch (err) {
    const unavailable = ['MODULE_NOT_FOUND', 'ERR_MODULE_NOT_FOUND', 'ERR_PACKAGE_PATH_NOT_EXPORTED'].includes(err.code)
    return { name, status: unavailable ? 'error' : 'fail', detail: err.message.slice(0, 180) }
  }
}

function registryChecks (factory, version) {
  // prismarine-block creates a sign parser which asks for the registry again
  // by version. Keep that nested lookup on this candidate as well. No async
  // work or third-party checkout code runs during this substitution.
  const fromRegistry = createRequire(require.resolve('prismarine-registry'))
  const original = fromRegistry('minecraft-data')
  const entry = require.cache[fromRegistry.resolve('minecraft-data')]
  entry.exports = factory
  try {
    return probeRegistry(version)
  } finally {
    entry.exports = original
  }
}

function probeRegistry (version) {
  const id = versions.get(version).protocol
  const makeRegistry = require('prismarine-registry')
  const registry = makeRegistry(version)
  const checks = [
    probe('Registry lookup', () => {
      for (const r of [registry, makeRegistry(String(id))]) {
        assert(r?.version?.minecraftVersion === version && r.version.version === id && r.version.type === 'pc', 'Version and protocol do not agree')
      }
      // A protocol can span patch releases that share one data directory.
      return version + ' and protocol ' + id + ' resolve to the same dataset'
    }),
    probe('Indexes', () => {
      const counts = []
      for (const k of ['blocks', 'items', 'entities']) {
        const list = registry[k + 'Array']
        assert(list?.length, 'Empty ' + k)
        for (const row of list) {
          assert(registry[k][row.id] === row && registry[k + 'ByName'][row.name] === row, 'Index mismatch for ' + row.name)
          if (k === 'entities') {
            const keys = row.metadataKeys
            assert(Array.isArray(keys) && keys.length && keys.every(key => typeof key === 'string' && key) && new Set(keys).size === keys.length, 'Incomplete metadata for ' + row.name)
            if (registry.registries) assert(registry.registries['minecraft:entity_type']?.entries?.['minecraft:' + row.name]?.protocol_id === row.id, 'Registry ID mismatch for ' + row.name)
          }
        }
        counts.push(list.length + ' ' + k)
      }
      return counts.join(', ')
    }),
    probe('Login fixture', () => {
      const replay = makeRegistry(version)
      const preset = replay.loginPacket.dimensionCodec
      for (const section of Object.values(preset)) replay.loadDimensionCodec(section)
      const types = [
        ['dimension_type', replay.dimensionsById, replay.dimensionsByName],
        ['worldgen/biome', replay.biomes, replay.biomesByName],
        ['chat_type', replay.chatFormattingById, replay.chatFormattingByName]
      ]
      return types.map(([type, index, names]) => {
        const entries = preset['minecraft:' + type].entries
        assert(entries.length, 'Missing ' + type)
        for (const [i, { key }] of entries.entries()) {
          const offset = type === 'chat_type' && replay.supportFeature('incrementedChatType') ? 1 : 0
          const row = index[i + offset]
          assert(row && row === names[type === 'dimension_type' ? key.replace(/^minecraft:/, '') : key], 'Login index mismatch for ' + key)
        }
        return entries.length + ' ' + type
      }).join(', ')
    }),
    probe('prismarine-block', () => {
      const Block = require('prismarine-block')(registry)
      for (const entry of registry.blocksArray) {
        const block = Block.fromStateId(entry.defaultState, 0)
        assert(block.type === entry.id && block.name === entry.name, 'Wrong default state for ' + entry.name)
      }
      return 'All ' + registry.blocksArray.length + ' default states resolved'
    }),
    probe('prismarine-item', () => {
      const Item = require('prismarine-item')(registry)
      const stack = new Item(registry.itemsByName.stone.id, 3)
      const restored = Item.fromNotch(Item.toNotch(stack))
      assert(restored?.name === 'stone' && restored.count === 3, 'Stack changed on round trip')
      return 'Stone stack round trip'
    }),
    probe('prismarine-windows', () => {
      const { createWindow } = require('prismarine-windows')(registry)
      const window = createWindow(0, 'minecraft:inventory', 'Inventory')
      const Item = require('prismarine-item')(registry)
      window.updateSlot(36, new Item(registry.itemsByName.stone.id, 3))
      assert(window.hotbarStart === 36 && window.items().some(i => i.slot === 36 && i.name === 'stone' && i.count === 3), 'Wrong hotbar stack')
      return 'First hotbar slot resolves to 36'
    }),
    probe('prismarine-recipe', () => {
      const { Recipe } = require('prismarine-recipe')(registry)
      const table = registry.itemsByName.crafting_table.id
      const plank = registry.itemsByName.oak_planks.id
      assert(Recipe.find(table).some(r => !r.requiresTable && r.result.id === table && r.result.count === 1 &&
        r.delta.some(d => d.id === plank && d.count === -4)), 'Missing crafting table recipe')
      return 'Four oak planks yield one crafting table'
    })
  ]
  if (version === '26.4') {
    // Check the two lookups required by component hashing on the gameplay PR.
    // This is a prerequisite check, not a simulated inventory click.
    checks.push(probe('Item component references', () => {
      const missing = []
      for (const [key, name, id] of [['potion', 'water', 0], ['sound_event', 'item.wolf_armor.break', 1246]]) {
        const registryKey = 'minecraft:' + key
        const value = 'minecraft:' + name
        const dynamic = registry.loginPacket.dimensionCodec[registryKey]
        const found = dynamic
          ? dynamic.entries[id]?.key === value
          : registry.registries?.[registryKey]?.entries?.[value]?.protocol_id === id
        if (!found) missing.push(registryKey + ' ID ' + id)
      }
      assert(!missing.length, 'Unresolved ' + missing.join(', '))
      return 'Water and custom break sound IDs resolve'
    }))
  }
  return checks
}

module.exports = { reviewedLoader, registryChecks }
