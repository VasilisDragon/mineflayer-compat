'use strict'

const { mkdir, readFile, writeFile } = require('node:fs/promises')
const { join, dirname } = require('node:path')
const { versions } = require('./versions.cjs')
const { toolCredit, finishReport, escapeMarkdown } = require('./report.cjs')

const { validBranch } = require('./pr-sources.cjs')
const { packageName } = require('./release-sources.cjs')

const botRepo = 'mineflayer'
const loaderRepo = 'node-minecraft-data'
const dataRepo = 'minecraft-data'
const core = [botRepo, loaderRepo, dataRepo]
const maxLinks = 40
const groups = {
  inventory: ['prismarine-item', 'prismarine-windows', 'prismarine-recipe'],
  movement: ['prismarine-chunk', 'prismarine-physics', 'prismarine-world'],
  swing: ['prismarine-entity'],
  metadata: ['prismarine-entity', 'prismarine-block']
}
const shared = ['node-minecraft-protocol', 'prismarine-registry', 'protodef']
const probes = {
  inventory: 'Confirm the same inventory slot on client and server after a potion shift-click.',
  movement: 'Observe spawn, chunk loading and movement on vanilla.',
  swing: 'Check the emitted hand against the received swing packet.',
  metadata: 'Compare the metadata event against the server action.'
}

const slug = /^[a-z0-9][a-z0-9_.-]{0,79}$/
const sha = /^[0-9a-f]{40}$/
const id = p => p.repo + '#' + p.number
const byId = (a, b) => a.repo === b.repo ? a.number - b.number : a.repo < b.repo ? -1 : 1
const validRef = p => typeof p?.repo === 'string' && slug.test(p.repo) && Number.isSafeInteger(p.number) && p.number > 0
const validSha = s => typeof s === 'string' && sha.test(s)
const record = v => !!v && typeof v === 'object' && !Array.isArray(v)

function references (links) {
  const refs = new Map()
  for (const link of links) {
    const match = /^https:\/\/github\.com\/prismarinejs\/([a-z0-9_.-]+)\/pull\/([1-9]\d*)(?:\/(?:files|commits|checks)?)?(?:[?#]\S*)?$/i.exec(link)
    if (!match) throw Error('Use one public PrismarineJS pull request URL per entry.')
    const ref = { repo: match[1].toLowerCase(), number: Number(match[2]) }
    if (!validRef(ref)) throw Error('Invalid repository or PR number.')
    refs.set(id(ref), ref)
  }
  if (!refs.size || refs.size > maxLinks) throw Error('Supply 1 to ' + maxLinks + ' distinct PR links.')
  return [...refs.values()].sort(byId)
}

function pins (map = {}) {
  if (!record(map) || Object.entries(map).some(([repo, value]) => !slug.test(repo) || !validSha(value))) throw Error('Expected repository names and full Git SHAs.')
  return Object.fromEntries(Object.keys(map).sort().map(k => [k, map[k]]))
}

function normalize (snapshot) {
  if (snapshot?.schemaVersion !== 1 || !Array.isArray(snapshot.prs) || !snapshot.prs.length) throw Error('Expected a version 1 snapshot with PRs.')
  const rows = new Map()
  for (const p of snapshot.prs) {
    if (!validRef(p)) throw Error('Invalid repository or PR number in snapshot.')
    const row = { repo: p.repo, number: p.number }
    if (typeof p.error === 'string' && p.error.trim()) row.error = p.error
    else {
      if (!['open', 'closed', 'merged'].includes(p.state) || typeof p.title !== 'string' ||
          typeof p.draft !== 'boolean' || !validSha(p.head) || !validSha(p.base) ||
          (p.tree !== undefined && !validSha(p.tree))) throw Error('Incomplete PR metadata for ' + id(p))
      Object.assign(row, { title: p.title, state: p.state, draft: p.draft, head: p.head, base: p.base, pins: pins(p.pins) })
      for (const key of ['baseRef', 'headRef']) {
        if (p[key] !== undefined) {
          if (!validBranch(p[key])) throw Error('Invalid snapshot branch.')
          row[key] = p[key]
        }
      }
      if (p.mergeable !== undefined) {
        if (p.mergeable !== null && typeof p.mergeable !== 'boolean') throw Error('Invalid snapshot mergeability.')
        row.mergeable = p.mergeable
      }
      if (p.mergeCommit !== undefined) {
        if (p.state !== 'merged' || !validSha(p.mergeCommit)) throw Error('Invalid snapshot merge commit.')
        row.mergeCommit = p.mergeCommit
      }
      if (p.tree) row.tree = p.tree
      if (p.pinTrees) row.pinTrees = pins(p.pinTrees)
      if (p.warnings !== undefined) {
        if (!Array.isArray(p.warnings) || p.warnings.some(w => typeof w !== 'string')) throw Error('Invalid snapshot warnings.')
        row.warnings = [...new Set(p.warnings)].sort()
      }
    }
    const previous = rows.get(id(p))
    if (previous && JSON.stringify(previous) !== JSON.stringify(row)) throw Error('Conflicting snapshots for ' + id(p) + '. Refresh the input.')
    rows.set(id(p), row)
  }
  return { schemaVersion: 1, prs: [...rows.values()].sort(byId) }
}

function role (repo, focus) {
  if (core.includes(repo)) return 'source'
  if (repo === 'minecraft-data-generator') return 'generation'
  if (shared.includes(repo) || focus.some(k => groups[k].includes(repo))) return 'companion'
  return 'outside'
}

function relation (bot, p) {
  const pin = bot?.pins[p.repo]
  if (!pin || !p.head) return null
  const tree = bot.pinTrees?.[p.repo]
  if (pin === p.head) return { pin, match: 'commit' }
  if (!tree || !p.tree) return { pin, match: 'unconfirmed' }
  return { pin, match: tree === p.tree ? 'same-tree' : 'different-tree' }
}

// An exact base/head match is evidence for a stack edge in this snapshot.
// A branch name, title or revision prefix alone never selects its parent.
function stack (rows) {
  const edges = new Map()
  for (const p of rows) {
    const parents = rows.filter(q => q.head === p.base)
    if (parents.length > 1) return null
    if (parents.length) edges.set(p, parents[0])
  }
  for (const p of rows) {
    const seen = new Set()
    for (let q = p; q; q = edges.get(q)) {
      if (seen.has(q)) return null
      seen.add(q)
    }
  }
  return edges
}

function titleTags (title) {
  return [...title.matchAll(/\bv?\d+\.\d+(?:\.\d+)*(?:[ -]?(?:rc|release[ -]?candidate|pre(?:[ -]?release)?|snapshot|preview)[ -]?\d*)?\b/gi)]
}

function target (title, version) {
  const tags = titleTags(title)
  const matches = tags.filter(([tag]) => tag.replace(/^v/i, '') === version)
  if (/\bbedrock\b/i.test(title)) {
    if (!matches.length || !/\b(java|pc)\b/i.test(title)) return 'other'
    const explicit = matches.some(m => /\b(?:java(?: edition)?|pc)\s+$/i.test(title.slice(0, m.index)))
    return explicit ? 'title' : 'ambiguous'
  }
  if (!tags.length) return 'unknown'
  if (matches.length) return 'title'
  // An open-ended range like "26.2+" may affect later updates even if
  // it isn't the version bump. Do not select a stack on that basis alone.
  const parts = version.split('.').map(Number)
  for (const [, minimum] of title.matchAll(/\bv?(\d+\.\d+(?:\.\d+)*)\+/gi)) {
    const lower = minimum.split('.').map(Number)
    const delta = Array.from({ length: Math.max(lower.length, parts.length) },
      (_, i) => (parts[i] ?? 0) - (lower[i] ?? 0)).find(n => n !== 0)
    if (delta > 0) return 'range'
  }
  return 'other'
}

function classifySnapshot (input, version, focus = 'all') {
  return planFor(normalize(input), version, focus)
}

function planFor ({ prs }, version, focus, openOnly = false) {
  if (!versions.has(version)) throw Error('Unsupported Java version.')
  if (focus !== 'all' && !Object.hasOwn(groups, focus)) throw Error('Choose inventory, movement, swing, metadata or all.')
  const scopes = focus === 'all' ? Object.keys(groups) : [focus]
  const issues = new Set()
  const selected = {}
  const ledger = []
  const rows = Object.groupBy(prs, p => p.repo)
  const names = [...new Set([...core, ...Object.keys(rows)])]

  // Resolve bot, then loader, then its actual data pointer before considering
  // downstream repos. A linked revision can lack a release in its title.
  for (const repo of names) {
    const kind = role(repo, scopes)
    const bot = selected[botRepo]
    const loader = selected[loaderRepo]
    const pointer = repo === dataRepo ? loader?.pins[dataRepo] : bot?.pins[repo]
    const candidates = []
    const group = rows[repo] ?? []
    for (const p of group) {
      const binding = relation(bot, p)
      const row = { id: id(p), role: kind, head: p.head, state: p.state, draft: p.draft, binding }
      if (p.warnings?.length) row.warnings = p.warnings
      ledger.push(row)
      if (p.error) {
        Object.assign(row, { decision: 'blocked', reason: p.error })
        if (kind === 'source') issues.add(id(p) + ' lacks metadata.')
        continue
      }
      const release = target(p.title, version)
      const pkg = packageName(repo) && /^release v?(\d+\.\d+\.\d+)$/i.exec(p.title.trim())?.[1]
      if (openOnly && p.state !== 'open') {
        const reason = id(p) + ' is now ' + p.state + '. The open PR search is stale.'
        Object.assign(row, { decision: 'excluded', reason })
        if (kind === 'source' && release !== 'other' && (repo !== dataRepo || pointer === p.head)) issues.add(reason)
      } else if (kind === 'outside') {
        Object.assign(row, { decision: 'excluded', reason: 'Outside the selected runtime checks.' })
      } else if (pkg && p.state !== 'closed') {
        // A package version can even coincide with the requested Java version.
        Object.assign(row, { decision: 'separate', packageVersion: pkg, reason: 'Check npm release ' + pkg + ' separately from the Java stack.' })
      } else if (p.state === 'closed' || release === 'other') {
        Object.assign(row, { decision: 'excluded', reason: p.state === 'closed' ? 'Closed without merge.' : 'Title indicates a different edition or release.' })
      } else if (release === 'ambiguous') {
        Object.assign(row, { decision: 'unresolved', reason: 'Mixed editions. Confirm which release applies to Java.' })
        if (kind === 'source') issues.add(id(p) + ' needs Java edition confirmation.')
      } else if (release === 'range' && pointer !== p.head && binding?.match !== 'same-tree') {
        Object.assign(row, { decision: 'separate', reason: 'Release range may apply. Inspect separately before including this change.' })
      } else if (release === 'unknown' && pointer !== p.head && binding?.match !== 'same-tree') {
        Object.assign(row, { decision: 'unresolved', reason: 'No release in title or matching dependency evidence.' })
        if (kind === 'source') issues.add(id(p) + ' needs version confirmation.')
      } else {
        row.releaseEvidence = release === 'title' ? 'title' : 'dependency'
        candidates.push(p)
      }
    }

    const edges = stack(candidates)
    const parentSet = new Set(edges?.values())
    const tips = candidates.filter(p => !parentSet.has(p))
    const linked = candidates.filter(p => p.head === pointer)
    let choice
    if (!edges) {
      if (kind === 'source') issues.add('Ambiguous or cyclic parentage in ' + repo + '.')
    } else if (repo === dataRepo) {
      if (linked.length === 1) choice = linked[0]
      else if (!pointer) issues.add('Confirm the data submodule for the selected Java stack. Package releases are checked separately.')
      else issues.add('Identify one data PR for the loader pin ' + pointer + '.')
    } else if (kind === 'source') {
      if (tips.length === 1 && !group.some(p => p.error)) choice = tips[0]
      else issues.add('Identify one ' + repo + ' stack tip for ' + version + '.')
    }
    if (choice) selected[repo] = choice
    for (const p of candidates) {
      const row = ledger.find(r => r.id === id(p))
      const parent = edges?.get(p)
      if (parent) row.parent = id(parent)
      if (p === choice) {
        row.decision = 'selected'
        row.reason = repo === dataRepo ? 'Exact submodule commit in ' + id(loader) + '.' : 'Unique stack tip in scope.'
      } else if (!edges) {
        row.decision = 'blocked'
        row.reason = 'Cannot establish a unique parent chain.'
      } else if (choice && edges.get(choice) === p && repo === dataRepo) {
        row.decision = 'control'
        row.reason = 'Direct data parent. Compare separately with the same loader.'
      } else if (kind === 'companion' && row.binding?.match === 'commit') {
        row.decision = 'inspect'
        row.reason = 'Exact bot dependency. Check this installation first.'
      } else if (parentSet.has(p)) {
        row.decision = 'parent'
        row.reason = 'Base of another supplied PR. Do not apply twice.'
      } else if (kind === 'generation') {
        row.decision = 'separate'
        row.reason = 'Check regenerated output separately.'
      } else if (kind === 'companion') {
        row.decision = 'inspect'
        row.reason = 'Verify the installed revision in the trusted runtime.'
      } else {
        row.decision = 'alternative'
        row.reason = choice ? 'Outside the loader’s selected data revision.' : 'No unique selection. Review separately.'
      }
    }
  }

  const bot = selected[botRepo]
  const loader = selected[loaderRepo]
  const data = selected[dataRepo]
  const checks = []
  const unlistedPins = Object.entries(bot?.pins ?? {})
    .filter(([name]) => !rows[name] && role(name, scopes) !== 'outside')
    .map(([repo, pin]) => ({ repo, pin }))
  if (bot && loader && data && !issues.size) {
    const add = (purpose, revision) => checks.push({
      purpose,
      data: revision.id,
      revision: revision.head,
      args: ['check', '--version', version, '--mineflayer', bot.head, '--node-minecraft-data', loader.head, '--minecraft-data', revision.head, '--format', 'json']
    })
    add('intended', { id: id(data), head: data.head })
    const control = ledger.find(row => row.decision === 'control')
    if (control) add('parent-control', control)
  }
  function companions (name) {
    return [...shared, ...groups[name]].flatMap(repo => {
      const active = ledger.filter(row => row.id.startsWith(repo + '#') && ['inspect', 'parent'].includes(row.decision))
      const exact = active.filter(row => row.binding?.match === 'commit')
      const matching = active.filter(row => row.binding?.match === 'same-tree')
      const first = exact.length ? exact : matching.length ? matching : active.filter(row => row.decision === 'inspect')
      return first.map(row => row.id)
    })
  }
  return {
    schemaVersion: 1,
    ...toolCredit('planning only'),
    version,
    focus,
    status: issues.size ? 'needs_input' : 'planned',
    exitCode: issues.size ? 2 : 0,
    scope: 'Planning only. No compatibility checks have run.',
    issues: [...issues],
    unlistedPins,
    decisions: ledger,
    checks,
    followUp: scopes.map(name => ({
      name,
      probe: probes[name],
      companions: companions(name)
    }))
  }
}

function renderPlan (plan, format = 'markdown') {
  const md = format === 'markdown'
  const text = s => md ? escapeMarkdown(s) : s
  const lines = [
    (md ? '## ' : '') + 'Java ' + plan.version + ' · ' + plan.focus + ' · ' + plan.status.replace('_', ' '),
    '', plan.scope, ''
  ]
  for (const issue of plan.issues) lines.push('- ' + text(issue))
  if (plan.checks.length) {
    lines.push('Start with the installed bot. These synthetic cases use the proposed loader.', '')
    for (const c of plan.checks) {
      lines.push('- ' + c.purpose + ' · ' + c.data + ' @ ' + c.revision.slice(0, 8))
    }
    lines.push('', 'Use --format json to read the pinned CLI inputs from checks[].args.')
  }
  if (plan.unlistedPins.length) {
    lines.push('', 'Bot dependencies with no PR in the list', '')
    for (const item of plan.unlistedPins) lines.push('- ' + item.repo + ' @ ' + item.pin.slice(0, 8))
  }
  lines.push('', (md ? '### ' : '') + 'PR decisions', '')
  for (const row of plan.decisions) {
    const [name, number] = row.id.split('#')
    const label = md ? '[' + row.id + '](https://github.com/PrismarineJS/' + name + '/pull/' + number + ')' : row.id
    const extra = [
      row.head?.slice(0, 8), row.draft && 'draft', row.state === 'merged' && 'merged',
      row.parent && 'based on ' + row.parent,
      row.binding && 'bot pin ' + row.binding.pin.slice(0, 8) + ' (' + row.binding.match + ')'
    ].filter(Boolean)
    lines.push('- ' + label + ' · ' + row.decision + ' · ' + text(row.reason) + (extra.length ? ' ' + extra.join(' · ') : ''))
    for (const warning of row.warnings ?? []) lines.push('  - ' + text(warning))
  }
  lines.push('', (md ? '### ' : '') + 'Live checks to consider', '')
  for (const item of plan.followUp) lines.push('- ' + item.probe + (item.companions.length ? ' Inspect ' + item.companions.join(', ') + '.' : ''))
  return finishReport(lines, format, plan)
}

async function classify (opts, request) {
  const { pr, links, snapshot, out, version, focus } = opts
  if ([pr, links, snapshot].filter(Boolean).length !== 1) throw Error('Choose one of --pr, --links or --snapshot.')
  if (opts.via && (opts.via !== 'gh' || snapshot)) throw Error('Use --via gh only with public PR links.')
  if (focus && focus !== 'all' && !Object.hasOwn(groups, focus)) throw Error('Choose inventory, movement, swing, metadata or all.')
  const read = async file => (await readFile(file, 'utf8')).replace(/^\uFEFF/, '')
  let data
  if (snapshot) data = JSON.parse(await read(snapshot))
  else {
    const refs = references(links ? (await read(links)).trim().split(/\s+/) : [pr].flat())
    const { resolvePRs, viaGitHubCLI } = require('./pr-sources.cjs')
    data = { schemaVersion: 1, prs: await resolvePRs(refs, opts.via ? viaGitHubCLI : request) }
  }
  const snapshotData = normalize(data)
  const plan = planFor(snapshotData, version, focus ?? 'all', opts.openOnly)
  if (out) {
    await mkdir(dirname(out), { recursive: true })
    await mkdir(out)
    await writeFile(join(out, 'snapshot.json'), JSON.stringify(snapshotData, null, 2) + '\n')
    await writeFile(join(out, 'plan.json'), JSON.stringify(plan, null, 2) + '\n')
    await writeFile(join(out, 'summary.md'), renderPlan(plan) + '\n')
  }
  return plan
}

module.exports = { classifySnapshot, classify, references, renderPlan, target, titleTags, maxLinks }
