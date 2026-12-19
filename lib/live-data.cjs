'use strict'

const { hash } = require('node:crypto')
const { createRequire, registerHooks } = require('node:module')
const { dirname, join, resolve } = require('node:path')
const { fileURLToPath, pathToFileURL } = require('node:url')

function fingerprint (url, version) {
  if (!url?.startsWith('file:')) return 'not observed'
  const file = fileURLToPath(url)
  const data = require.cache[file]?.exports(version)
  if (!data?.protocol) return 'not observed'
  let release = 'unversioned'
  try {
    const pkg = require(join(dirname(file), 'package.json'))
    if (pkg.name === 'minecraft-data' && typeof pkg.version === 'string' && /^[\w.+-]+$/.test(pkg.version)) release = pkg.version
  } catch {
    // A locally generated loader may have no package manifest.
  }
  const action = data.protocol.play?.toServer?.types?.packet_entity_action
  const field = action?.[1]?.find?.(f => f.name === 'actionId')?.type
  const type = Array.isArray(field) ? field[0] : field
  const digest = hash('sha256', JSON.stringify(data.protocol)).slice(0, 12)
  return release + ' · sneakUsesEntityAction=' + data.supportFeature('sneakUsesEntityAction') +
    ' · entity_action.actionId=' + (type ?? 'unknown') + ' · protocol SHA-256 ' + digest
}

// Observe the actual CommonJS imports in this worker. require.resolve on the
// data package would miss overrides and can point at a different installation.
function observeData (local, minecraftData) {
  const loader = join(dirname(local.resolve('./package.json')), 'lib/loader.js')
  const bot = createRequire(loader)
  const serializer = join(dirname(bot.resolve('minecraft-protocol')), 'transforms/serializer.js')
  const consumers = new Map([
    [pathToFileURL(loader).href, 'Mineflayer'],
    [pathToFileURL(serializer).href, 'minecraft-protocol'],
    [pathToFileURL(bot.resolve('prismarine-registry')).href, 'prismarine-registry']
  ])
  const override = minecraftData && pathToFileURL(require.resolve(resolve(minecraftData))).href
  const imports = new Map()
  registerHooks({
    resolve (specifier, context, next) {
      if (specifier !== 'minecraft-data') return next(specifier, context)
      const target = override ? { url: override, shortCircuit: true } : next(specifier, context)
      if (consumers.has(context.parentURL)) imports.set(context.parentURL, target.url)
      return target
    }
  })
  return version => Object.fromEntries(Array.from(consumers, ([parent, name]) =>
    ['minecraft-data for ' + name, fingerprint(imports.get(parent), version)]))
}

module.exports = { observeData }
