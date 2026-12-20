'use strict'

const { dirname, join } = require('node:path')
const { hash } = require('node:crypto')
const { source, installedSources, readFiles, readData } = require('./sources.cjs')
const { reviewedLoader, registryChecks } = require('./registry.cjs')
const { checkSwing, demoSwing } = require('./swing.cjs')
const { versions } = require('./versions.cjs')
const { installedMode, installedSuite, runInstalled } = require('./installed.cjs')

const root = name => dirname(require.resolve(name + '/package.json'))
const installed = name => name + '@' + require(name + '/package.json').version
const incomplete = (name, err) => ({ name, status: 'error', detail: err.message.split('\n')[0].slice(0, 250) })

function listedVersions (file) {
  // Match the whole module so an override cannot replace the list we check.
  const literal = file.match(/^\s*const\s+testedVersions\s*=\s*\[([\s'".,\d]*)\]\s*;?\s*module\.exports\s*=\s*\{([^{}]*)\}\s*;?\s*$/)
  if (!literal) return null
  const fields = literal[2].trim().replace(/,$/, '').split(',').map(field => field.trim())
  if (fields[0] !== 'testedVersions') return null
  if (fields.length !== 1 && (fields.length !== 3 ||
    !/^latestSupportedVersion\s*:\s*testedVersions\s*\[\s*testedVersions\.length\s*-\s*1\s*\]$/.test(fields[1]) ||
    !/^oldestSupportedVersion\s*:\s*testedVersions\s*\[\s*0\s*\]$/.test(fields[2]))) return null
  const values = literal[1].trim().replace(/,$/, '').split(',').map(v => v.trim())
  if (values.some(v => !/^(['"])\d+(?:\.\d+)+\1$/.test(v))) return null
  return values.map(v => v.slice(1, -1))
}

function declaration (file, version) {
  const supported = listedVersions(file)
  if (!supported) return incomplete('Mineflayer', Error('Unrecognized testedVersions list'))
  const listed = supported.includes(version)
  return { name: 'Mineflayer', status: listed ? 'pass' : 'fail', detail: version + (listed ? ' listed' : ' missing') + ' in testedVersions' }
}

async function check (opts) {
  const { version } = opts
  const demo = opts.command === 'demo'
  const sources = { Consumers: ['prismarine-registry', 'prismarine-block', 'prismarine-item', 'prismarine-windows', 'prismarine-recipe', 'protodef'].map(installed).join(', ') }
  const rows = []
  const result = { version, mode: demo ? 'Offline npm demo · synthetic packets' : 'Repository check · synthetic packets', sources, rows }
  let bot, loader, wrapper
  try {
    if (opts.installed) {
      result.mode = 'Installed Mineflayer and data · synthetic packets · pinned consumers'
      if (opts.runInstalled) {
        result.mode = installedMode
        result.suite = installedSuite
      }
      opts = { ...opts, ...await installedSources(opts.installed) }
      result.resolvedVersions = opts.resolvedVersions
    }
    const mf = await source('mineflayer', demo ? root('mineflayer') : opts.mineflayer)
    bot = await readFiles(mf, ['lib/version.js', 'lib/plugins/entities.js'])
    sources.Mineflayer = demo ? installed('mineflayer') : mf.label()
    wrapper = await source('node-minecraft-data', opts.nodeMinecraftData ?? root('minecraft-data'))
    loader = await reviewedLoader(wrapper)
    sources.Loader = opts.nodeMinecraftData ? wrapper.label() : installed('minecraft-data')
  } catch (err) {
    rows.push({ name: 'Source setup', checks: [incomplete('Source setup', err)] })
    return result
  }
  const refs = demo ? [join(root('minecraft-data'), 'minecraft-data')] : [opts.minecraftData].flat()
  for (const [i, ref] of refs.entries()) {
    const name = demo ? 'Published packages' : 'Data ' + (i + 1)
    const checks = [declaration(bot['lib/version.js'], version)]
    const row = { name, checks }
    rows.push(row)
    try {
      // A pinned loader can vendor the tables in its own Git tree.
      const src = opts.vendored
        ? { read: p => wrapper.read('minecraft-data/' + p), label: () => wrapper.label() + '/minecraft-data' }
        : await source('minecraft-data', ref)
      const input = await readData(src, version)
      sources[name] = demo ? installed('minecraft-data') : src.label()
      if (opts.fingerprint) sources['Data inputs SHA-256'] = hash('sha256', JSON.stringify(input))
      if (!demo && /^\d+$/.test(ref)) row.name += ' · minecraft-data #' + ref
      const factory = loader(version, input)
      checks.push(...registryChecks(factory, version))
      const { protocol, supportFeature } = factory(version)
      checks.push(...checkSwing({ protocol, supportFeature, source: bot['lib/plugins/entities.js'], version }))
    } catch (err) {
      checks.push(incomplete('Candidate', err))
    }
    if (opts.installed && opts.runInstalled) {
      try {
        const app = await runInstalled(opts.mineflayer, version)
        sources['Installed consumers'] = app.consumers
        checks.push(...app.checks)
      } catch (err) {
        checks.push(incomplete('Installed registry', err))
        if (version === '26.4') checks.push({ name: 'Split-stack components', status: 'skip', detail: 'Installed checks unavailable' })
      }
    }
  }
  return result
}

async function run (opts) {
  if (opts.command === 'demo' && opts.version === 'all') {
    const rows = []
    const sources = {}
    for (const version of versions.keys()) {
      const demo = await run({ ...opts, version })
      for (const row of demo.rows) rows.push({ ...row, name: version + ' · ' + row.name })
      Object.assign(sources, demo.sources)
    }
    return { version: [...versions.keys()].join(', '), mode: 'Offline demos · synthetic packets', sources, rows }
  }
  if (opts.command === 'live') {
    const { live, liveSuite } = require('./live.cjs')
    try {
      return await live(opts)
    } catch (err) {
      return {
        version: opts.version,
        mode: 'live',
        suite: liveSuite(opts),
        sources: {},
        rows: [{ name: 'Local vanilla', checks: [incomplete('Live setup', err)] }]
      }
    }
  }
  if (opts.command === 'demo' && opts.version === '26.4') {
    return {
      version: opts.version,
      mode: 'Offline demo · synthetic packets',
      sources: {
        Listener: 'PrismarineJS/mineflayer#4263 @ 9257eb282d44',
        Mapper: 'PrismarineJS/minecraft-data#1358 @ 0ef6b67ee534',
        Codec: installed('protodef')
      },
      rows: demoSwing()
    }
  }
  return check(opts)
}

module.exports = { run, listedVersions }
