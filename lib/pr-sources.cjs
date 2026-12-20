'use strict'

const execute = require('node:util').promisify(require('node:child_process').execFile)
const api = 'https://api.github.com/repos/PrismarineJS'
const raw = 'https://raw.githubusercontent.com/PrismarineJS'
const nodePackages = new Set(['minecraft-data', 'minecraft-protocol', 'mojangson', 'protodef', 'vec3'])

async function download (url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(15000), redirect: 'error' })
  if (!response.ok) {
    await response.body?.cancel()
    throw Error('GitHub returned HTTP ' + response.status)
  }
  return response.text()
}

// Explicit opt-in for public API reads through an existing GitHub CLI login.
// Raw source reads still use the public endpoint without credentials.
async function viaGitHubCLI (url) {
  if (url.startsWith(raw + '/')) return download(url)
  if (!url.startsWith(api + '/') && !url.startsWith('https://api.github.com/search/issues?')) throw Error('Unsupported metadata endpoint')
  const endpoint = url.slice('https://api.github.com/'.length)
  const { stdout } = await execute('gh', ['api', '--hostname', 'github.com', '--method', 'GET', endpoint],
    { windowsHide: true, timeout: 15000, maxBuffer: 4 * 1024 * 1024 })
  return stdout
}

function validBranch (value) {
  return typeof value === 'string' && value.length > 0 && value !== '@' &&
    !/[\x00-\x20\x7f~^:?*\[\\]/.test(value) && !value.includes('..') && !value.includes('@{') &&
    !value.endsWith('.') && value.split('/').every(part => part && !part.startsWith('.') && !part.endsWith('.lock'))
}

function sha (value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{40}$/i.test(value)) throw Error('Missing full SHA')
  return value.toLowerCase()
}

// Interpret direct dependency specs as data. Never fetch a URL from a manifest.
function manifestPins ({ dependencies }) {
  if (!dependencies || typeof dependencies !== 'object' || Array.isArray(dependencies)) throw Error('Missing dependencies')
  const pins = {}
  for (const [name, spec] of Object.entries(dependencies)) {
    if (typeof spec !== 'string') continue
    const repo = nodePackages.has(name) ? 'node-' + name : name
    if (!/^(?:node|prismarine)-[a-z0-9-]+$/.test(repo)) continue
    const match = /^https:\/\/codeload\.github\.com\/[\w-]+\/([\w.-]+)\/tar\.gz\/([a-f0-9]{40})$/i.exec(spec) ||
      /^https:\/\/github\.com\/[\w-]+\/([\w.-]+)\/archive\/([a-f0-9]{40})\.tar\.gz$/i.exec(spec) ||
      /^(?:github:|(?:git\+)?https:\/\/github\.com\/)?[\w-]+\/([\w.-]+?)(?:\.git)?#([a-f0-9]{40})$/i.exec(spec)
    if (match && match[1].toLowerCase() === repo) pins[repo] = sha(match[2])
  }
  return pins
}

function warn (row, message) {
  row.warnings ??= []
  if (!row.warnings.includes(message)) row.warnings.push(message)
}

async function loaderPin (revision, request) {
  const result = JSON.parse(await request(`${api}/node-minecraft-data/git/trees/${revision}`))
  if (result.truncated || sha(result.sha) !== revision) throw Error('Incomplete loader tree')
  const link = result.tree.find(entry => entry.path === 'minecraft-data' && entry.type === 'commit' && entry.mode === '160000')
  return sha(link?.sha)
}

async function resolvePRs (refs, request = download) {
  const json = async url => JSON.parse(await request(url))
  const rows = []
  for (const { repo, number } of refs) {
    const row = { repo, number }
    rows.push(row)
    try {
      const pr = await json(`${api}/${repo}/pulls/${number}`)
      if (!pr.title?.trim() || !['open', 'closed'].includes(pr.state) || typeof pr.draft !== 'boolean' || typeof pr.merged !== 'boolean') {
        throw Error('Incomplete PR metadata')
      }
      const head = sha(pr.head?.sha)
      const base = sha(pr.base?.sha)
      Object.assign(row, { title: pr.title, head, base, state: pr.merged ? 'merged' : pr.state, draft: pr.draft, pins: {} })
      for (const [key, value] of [['baseRef', pr.base?.ref], ['headRef', pr.head?.ref]]) {
        if (value !== undefined) {
          if (!validBranch(value)) throw Error('Invalid branch')
          row[key] = value
        }
      }
      if (pr.mergeable !== undefined) {
        if (pr.mergeable !== null && typeof pr.mergeable !== 'boolean') throw Error('Invalid mergeability')
        row.mergeable = pr.mergeable
      }
      if (pr.merged && typeof pr.merge_commit_sha === 'string' && /^[0-9a-f]{40}$/i.test(pr.merge_commit_sha)) row.mergeCommit = sha(pr.merge_commit_sha)
    } catch (err) {
      row.error = /^GitHub returned HTTP \d+$/.test(err?.message) ? err.message : 'PR metadata unavailable or incomplete'
      continue
    }

    if (repo === 'mineflayer') {
      try {
        row.pins = manifestPins(await json(`${raw}/${repo}/${row.head}/package.json`))
      } catch {
        warn(row, 'Could not read package.json dependencies')
      }
    } else if (repo === 'node-minecraft-data') {
      try {
        row.pins['minecraft-data'] = await loaderPin(row.head, request)
      } catch {
        warn(row, 'Could not verify the minecraft-data submodule')
      }
    }
  }

  // Different commits can represent the same files. Look up each tree once,
  // only for pairs that actually need comparing.
  const trees = new Map()
  async function treeFor (repo, commit) {
    const url = `${api}/${repo}/git/commits/${commit}`
    if (!trees.has(url)) {
      try {
        const result = await json(url)
        trees.set(url, sha(result.sha) === commit ? sha(result.tree?.sha) : null)
      } catch {
        trees.set(url, null)
      }
    }
    return trees.get(url)
  }
  for (const bot of rows.filter(row => row.repo === 'mineflayer' && row.pins)) {
    for (const [repo, pin] of Object.entries(bot.pins)) {
      const others = rows.filter(row => row.repo === repo && row.head && row.head !== pin)
      if (!others.length) continue
      const pinned = await treeFor(repo, pin)
      if (!pinned) {
        warn(bot, 'Could not read the pinned Git tree for ' + repo)
        continue
      }
      bot.pinTrees ??= {}
      bot.pinTrees[repo] = pinned
      for (const row of others) {
        const tree = await treeFor(repo, row.head)
        if (tree) row.tree = tree
        else warn(row, 'Could not read the PR Git tree')
      }
    }
  }
  return rows
}

module.exports = { resolvePRs, viaGitHubCLI, download, validBranch, loaderPin }
