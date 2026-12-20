'use strict'

const { readFile, realpath } = require('node:fs/promises')
const { hash } = require('node:crypto')
const { createRequire } = require('node:module')
const { dirname, join } = require('node:path')

const commit = /^[a-f0-9]{40}$/i
const registry = 'https://api.github.com/repos/PrismarineJS'
const raw = 'https://raw.githubusercontent.com/PrismarineJS'

async function download (url) {
  let result
  try {
    result = await fetch(url, { signal: AbortSignal.timeout(30000), redirect: 'error' })
  } catch (e) {
    throw Error('Cannot reach GitHub (' + (e.cause?.code ?? e.name) + '). Try local checkouts instead.')
  }
  if (!result.ok) {
    await result.body?.cancel()
    throw Error('GitHub returned HTTP ' + result.status + ' for ' + url + '. You can also supply a local checkout.')
  }
  return result.text()
}

// Only the three known repositories can be read remotely. Resolve moving refs
// once, before any of their files are requested.
async function source (repo, ref, request = download) {
  if (!['mineflayer', 'minecraft-data', 'node-minecraft-data'].includes(repo)) throw Error('Unsupported repository')
  if (typeof ref !== 'string' || !ref.trim()) throw Error('Provide a local directory, PR number or full SHA for ' + repo)
  const pr = !commit.test(ref) && /^[1-9]\d*$/.test(ref)
  const sha = pr ? JSON.parse(await request(registry + '/' + repo + '/pulls/' + ref)).head?.sha : commit.test(ref) ? ref.toLowerCase() : null
  if (pr && !commit.test(sha)) throw Error('GitHub did not return a commit for ' + repo + '#' + ref)
  const digests = new Map()
  async function read (path) {
    if (!/^[a-zA-Z0-9_.-]+(\/[a-zA-Z0-9_.-]+)*$/.test(path) || path.split('/').some(x => x === '.' || x === '..')) throw Error('Invalid input file')
    let contents
    if (sha) contents = await request(raw + '/' + repo + '/' + sha + '/' + path)
    else {
      try { contents = await readFile(join(ref, path), 'utf8') } catch (err) {
        throw Error('Cannot read ' + repo + '/' + path + ' from the selected directory (' + err.code + ')')
      }
    }
    digests.set(path, hash('sha256', contents))
    return contents
  }
  const label = () => sha
    ? 'PrismarineJS/' + repo + (pr ? '#' + ref : '') + '@' + sha
    : repo + ' local (' + hash('sha256', JSON.stringify([...digests].sort())).slice(0, 12) + ')'
  return { read, label }
}

async function readFiles (src, paths) {
  const entries = []
  // Bound parallelism for the larger registry tables.
  for (let i = 0; i < paths.length; i += 5) {
    entries.push(...await Promise.all(paths.slice(i, i + 5).map(async p => [p, await src.read(p)])))
  }
  return Object.fromEntries(entries)
}

function parse (text, path) {
  try { return JSON.parse(text) } catch { throw Error('Invalid JSON in ' + path) }
}

// Follow the checkout's dependency resolution without importing either package.
async function installedSources (path) {
  let manifest, pkg
  try {
    manifest = await realpath(join(path, 'package.json'))
    pkg = JSON.parse(await readFile(manifest, 'utf8'))
  } catch {
    throw Error('Cannot read package.json under --installed')
  }
  if (pkg.name !== 'mineflayer') throw Error('Expected a Mineflayer checkout under --installed')
  const local = createRequire(manifest)
  let dataManifest
  try {
    dataManifest = local.resolve('minecraft-data/package.json')
  } catch {
    throw Error('Cannot resolve minecraft-data from --installed. Install the checkout dependencies first.')
  }
  // Read the bot's own resolution, including nested installs. Version metadata
  // is optional and must never require running the target's entry point.
  async function dependencyVersion (name, file) {
    try {
      const path = file ?? local.resolve(name + '/package.json')
      const dependency = JSON.parse(await readFile(path, 'utf8'))
      return dependency.name === name ? dependency.version : null
    } catch {
      return null
    }
  }
  const loader = dirname(dataManifest)
  const resolvedVersions = {
    mineflayer: pkg.version,
    'minecraft-data': await dependencyVersion('minecraft-data', dataManifest),
    'minecraft-protocol': await dependencyVersion('minecraft-protocol')
  }
  return { mineflayer: dirname(manifest), nodeMinecraftData: loader, minecraftData: join(loader, 'minecraft-data'), resolvedVersions }
}

async function readData (src, version) {
  const map = parse(await src.read('data/dataPaths.json'), 'dataPaths.json').pc?.[version]
  if (!map) throw Error('Missing PC data mapping for ' + version)
  const fields = ['version', 'protocol', 'blocks', 'items', 'entities', 'recipes', 'biomes', 'loginPacket', 'language', 'blockCollisionShapes', 'enchantments']
  for (const name of ['registries', 'vanillaRecipes']) if (Object.hasOwn(map, name)) fields.push(name)
  const paths = fields.map(name => {
    const dir = map[name]
    if (!/^pc\/(?:latest|\d+(?:\.\d+)+)$/.test(dir)) throw Error('Missing or unsupported mapping for ' + name)
    return 'data/' + dir + '/' + name + '.json'
  })
  const common = ['data/pc/common/features.json', 'data/pc/common/protocolVersions.json']
  const files = await readFiles(src, [...paths, ...common])
  const data = Object.fromEntries(paths.map((path, i) => [fields[i], parse(files[path], path)]))
  return { data, features: parse(files[common[0]], common[0]), versions: parse(files[common[1]], common[1]) }
}

module.exports = { source, installedSources, readData, readFiles }
