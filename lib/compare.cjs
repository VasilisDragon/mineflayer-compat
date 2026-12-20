'use strict'

const { readFile, stat } = require('node:fs/promises')
const { join } = require('node:path')
const { isDeepStrictEqual } = require('node:util')
const { installedSources } = require('./sources.cjs')
const { installedMode, installedSuite } = require('./installed.cjs')
const { listedVersions } = require('./runner.cjs')
const { versions, liveVersions } = require('./versions.cjs')
const { checkNames: speedChecks } = require('./live-speed.cjs')
const { toolCredit, finishReport, clean, escapeMarkdown, reportFor, packageRolesFor } = require('./report.cjs')

const offlineScope = 'Synthetic checks cover the version declaration, data, pinned consumers and reviewed swing excerpts. These checks do not run the whole plugin or exercise gameplay.'

const checkModes = new Set([
  'Repository check · synthetic packets',
  'Installed Mineflayer and data · synthetic packets · pinned consumers',
  installedMode
])

const vanillaV2 = ['Chunk loading', 'Movement', 'Entity metadata', 'Sneak controls', 'Inventory synchronization']
const vanillaV3 = [...vanillaV2, 'Chest open and close', 'Chest transfer and reopen',
  'Immediate sneak placement', 'Held sneak placement', 'Equip and place']
const vanillaV4 = [...vanillaV3, ...speedChecks]
const liveAdditions = new Map([
  ['vanilla-v2', vanillaV2],
  ['vanilla-v3', vanillaV3],
  ['vanilla-v4', vanillaV4],
  ['vanilla-v5', [...vanillaV4, 'Split-stack components']],
  ['vanilla-speed-v1', speedChecks]
])

// Check both sides against the suite. A set difference alone misses the case
// where both inputs are truncated at the same check.
function validateCoverage (report, family, index) {
  const live = family === 'live'
  const modern = liveVersions.get(report.version).modern
  const speedOnly = live && report.suite === 'vanilla-speed-v1'
  const app = report.suite === installedSuite
  const failed = name => app && index.get(name)?.status === 'error'
  if (failed('Source setup') && index.size === 1 && report.sources.Consumers) return
  const names = []
  if (!live) {
    names.push('Mineflayer')
    // A data-loading error can precede all pinned probes. The independent
    // installed checks still run. A listener error omits just the two hands.
    if (!failed('Candidate') || index.has('Registry lookup')) {
      names.push('Registry lookup', 'Indexes', 'Login fixture', 'prismarine-block', 'prismarine-item',
        'prismarine-windows', 'prismarine-recipe')
      if (modern) names.push('Item component references')
    }
    if (failed('Candidate')) names.push('Candidate')
    else {
      names.push('Swing packets')
      if (!failed('Swing packets')) names.push('Main hand', 'Off hand')
    }
    if (app) {
      names.push('Installed registry')
      if (report.version === '26.4') names.push('Split-stack components')
    }
  } else if (!speedOnly) {
    names.push('Spawn and tracking', 'Empty main-hand swing', 'Water potion shift-click')
    if (!modern) names.push('Empty off-hand swing')
  }
  if (live && report.suite) names.push(...liveAdditions.get(report.suite))
  // A failed join has no observations. Preserve its suite and the other
  // side's evidence, but require verified inputs and keep exit code 2.
  const setupError = live && index.size === 1 && index.get('Live setup')?.status === 'error'
  if (!setupError) {
    const missing = names.filter(name => !index.has(name))
    if (missing.length) throw Error('Missing required checks for ' + report.version + ' (' + missing.join(', ') + ').')
    if (index.size !== names.length) throw Error('Checks disagree with the report suite.')
  }
  const keys = live
    ? ['Mineflayer', 'minecraft-protocol', 'minecraft-data', 'Vanilla server SHA-1', 'Protocol and registries SHA-256']
    : ['Mineflayer', 'Loader', 'Consumers']
  if (!live && (!failed('Candidate') || index.has('Registry lookup'))) keys.push('Data 1')
  if (live && report.suite) keys.push('Live consumers')
  if (app && !failed('Installed registry')) keys.push('Installed consumers')
  if (report.suite === 'vanilla-v5') keys.push('Inventory packages')
  if (speedOnly || report.suite === 'vanilla-v4' || report.suite === 'vanilla-v5') keys.push('Physics entry SHA-256')
  if (keys.some(k => !report.sources[k])) throw Error('Missing source information in comparison.')
  if (live && report.sources['Vanilla server SHA-1'] !== liveVersions.get(report.version).sha1) {
    throw Error('Unverified vanilla server for this version.')
  }
}

// Recompute summaries so a stale count cannot turn an incomplete input green.
function singleReport (raw) {
  const family = raw?.mode === 'live' ? 'live' : checkModes.has(raw?.mode) ? 'check' : null
  const supported = family === 'live' && raw.suite === 'vanilla-speed-v1' ? liveVersions : versions
  if (!family || !supported.has(raw.version) || !Array.isArray(raw.rows) || raw.rows.length !== 1) {
    throw Error('Expected one version and one result from check or live. Demos and multi-candidate reports cannot be compared.')
  }
  const validSuite = family === 'live'
    ? raw.suite === undefined || (liveAdditions.has(raw.suite) && (raw.suite !== 'vanilla-v5' || raw.version === '26.4'))
    : raw.suite === (raw.mode === installedMode ? installedSuite : undefined)
  if (!validSuite) throw Error('Unrecognized compatibility suite for this mode and version.')
  const checks = raw.rows[0]?.checks
  if (!Array.isArray(checks) || !checks.length || checks.some(c => typeof c?.name !== 'string' || !c.name.trim() ||
    typeof c.status !== 'string' || typeof c.detail !== 'string')) {
    throw Error('Missing or invalid checks in report.')
  }
  if (!raw.sources || typeof raw.sources !== 'object' || Array.isArray(raw.sources) ||
      Object.values(raw.sources).some(value => typeof value !== 'string' || !value.trim())) {
    throw Error('Invalid source information in comparison.')
  }
  const report = reportFor(raw)
  const index = new Map(report.rows[0].checks.map(c => [c.name, c]))
  if (index.size !== checks.length) throw Error('Duplicate check names in report.')
  if ((raw.counts !== undefined && !isDeepStrictEqual(raw.counts, report.counts)) ||
      (raw.exitCode !== undefined && raw.exitCode !== report.exitCode)) throw Error('Report summary disagrees with checks.')
  if (family === 'live' || report.suite === installedSuite || !report.counts.error) validateCoverage(report, family, index)
  const installed = report.mode.startsWith('Installed Mineflayer')
  return { version: report.version, family, installed, suite: report.suite, sources: report.sources, resolvedVersions: report.resolvedVersions, counts: report.counts, index }
}

async function input (path, side) {
  const info = await stat(path).catch(() => { throw Error('Cannot read --' + side) })
  if (info.isDirectory()) {
    const { mineflayer } = await installedSources(path)
    const file = await readFile(join(mineflayer, 'lib/version.js'), 'utf8')
      .catch(() => { throw Error('Cannot read lib/version.js in --' + side) })
    const listed = listedVersions(file)
    if (!listed?.length) throw Error('Unrecognized testedVersions in --' + side)
    return { mineflayer, listed }
  }
  if (!info.isFile()) throw Error('Expected a checkout directory or JSON file for --' + side)
  let raw
  try {
    raw = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''))
  } catch {
    throw Error('Cannot read --' + side + ' as a JSON report.')
  }
  try {
    return singleReport(raw)
  } catch (err) {
    const failure = Array.isArray(raw?.rows?.[0]?.checks) && raw.rows[0].checks.find(c => c?.status === 'error' && typeof c.detail === 'string')
    const detail = failure ? ' Recorded error — ' + clean(failure.detail).slice(0, 250) : ''
    const error = Error('--' + side + ' ' + err.message + detail)
    if (liveVersions.has(raw?.version)) error.reportVersion = raw.version
    throw error
  }
}

function change (before, after, added) {
  if (!after || (after.status !== 'pass' && after.status !== 'fail')) return 'incomplete'
  if (added) return after.status === 'pass' ? 'newPass' : 'newFailure'
  if (before?.status === 'pass') return after.status === 'pass' ? 'unchanged' : 'regression'
  if (before?.status === 'fail') return after.status === 'pass' ? 'fixed' : 'existing'
  return 'incomplete'
}

function pair (base, candidate) {
  if (base && candidate) {
    if (base.version !== candidate.version || base.family !== candidate.family) throw Error('Match the Minecraft version and use the same kind of report on both sides.')
    if (base.suite !== candidate.suite) throw Error('Compatibility suites differ. Capture both sides with the same CLI version and options.')
    if (base.sources.Consumers && candidate.sources.Consumers && base.sources.Consumers !== candidate.sources.Consumers) {
      throw Error('Pinned consumers differ. Rerun both sides with the same CLI installation.')
    }
  }
  const names = new Set([...(base?.index.keys() ?? []), ...(candidate?.index.keys() ?? [])])
  const checks = Array.from(names, name => {
    const before = base?.index.get(name)
    const after = candidate?.index.get(name)
    const evidence = c => c ? { status: c.status, detail: c.detail } : null
    return { name, change: change(before, after, !base), base: evidence(before), candidate: evidence(after) }
  })
  const side = r => r ? { counts: r.counts, sources: r.sources, installed: r.installed } : null
  const result = { version: (base ?? candidate).version, suite: (base ?? candidate).suite ?? null, base: side(base), candidate: side(candidate), checks }
  if (base?.installed || candidate?.installed) {
    result.installedPackages = Object.entries(packageRolesFor(result.suite)).map(([name, role]) => {
      const before = base?.resolvedVersions?.[name] ?? null
      const after = candidate?.resolvedVersions?.[name] ?? null
      return { name, base: before, candidate: after, changed: before && after ? before !== after : null, role }
    })
  }
  return result
}

function packageSummary (result) {
  return result.installedPackages.map(({ name, base, candidate, changed, role }) => {
    const versions = result.base && result.candidate && changed !== false
      ? (base ?? 'unknown') + ' → ' + (candidate ?? 'unknown')
      : base ?? candidate ?? 'unknown'
    return name + ' ' + versions + ' (' + role + ')'
  }).join(' · ')
}

async function evaluate ({ base, candidate, version }, run) {
  const left = base ? await input(base, 'base') : null
  const right = await input(candidate, 'candidate')
  const results = []
  const excludedVersions = []
  if ((!left || left.listed) && right.listed) {
    if (version !== 'all' && !versions.has(version) && liveVersions.has(version)) {
      throw Error('For Java ' + version + ', use live --speed-only on each checkout and supply the saved JSON reports.')
    }
    // Registry checks briefly substitute the selected loader. Keep runs serial.
    const probe = async (side, v) => side?.listed.includes(v)
      ? singleReport(await run({ command: 'check', installed: side.mineflayer, version: v }))
      : null
    for (const v of versions.keys()) {
      if (version !== 'all' && version !== v) continue
      if (!left?.listed.includes(v) && !right.listed.includes(v)) continue
      results.push(pair(await probe(left, v), await probe(right, v)))
    }
    if (!results.length) throw Error('Neither checkout lists a requested, reviewed release.')
    if (version === 'all') {
      for (const v of new Set([...(left?.listed ?? []), ...right.listed])) {
        if (versions.has(v)) continue
        excludedVersions.push(v)
        if (!left || left.listed.includes(v) === right.listed.includes(v)) continue
        const detail = (right.listed.includes(v) ? 'Added' : 'Removed') + ' release outside the supported test matrix.'
        results.push({ version: v, suite: null, base: null, candidate: null, checks: [{ name: 'Version coverage', change: 'incomplete', base: null, candidate: { status: 'error', detail } }] })
      }
    }
  } else {
    if (left?.listed || right.listed) throw Error('Use two installed checkouts or two JSON reports.')
    if (version !== 'all' && version !== right.version) throw Error('Requested version differs from the report.')
    results.push(pair(left, right))
  }
  const mode = right.family ?? 'check'
  let scope = offlineScope
  if (right.suite === installedSuite) {
    scope = 'Saved synthetic checks cover the version declaration, data, pinned consumers and reviewed swing excerpts. They also load the installed registry and initialize the blocks, entities and inventory plugins.'
    if (right.version === '26.4') scope += ' The split-stack check uses the installed item and window packages.'
    scope += ' These checks do not exercise gameplay.'
  } else if (right.suite === 'vanilla-v5') {
    scope = 'The split-stack check uses synthetic clicks in the installed inventory. The other observations come from the saved vanilla run.'
  } else if (mode === 'live') {
    scope = 'Saved vanilla observations cover only the listed checks and server version.'
  }
  return { mode, scope, excludedVersions, results }
}

function comparisonCredit (results, incomplete) {
  if (incomplete) return toolCredit('incomplete review')
  const live = results.some(r => r.mode === 'live')
  const synthetic = results.some(r => r.mode === 'check' || r.suite === 'vanilla-v5')
  if (live && synthetic) return toolCredit('synthetic checks and saved vanilla results', true)
  return toolCredit(live ? 'saved vanilla results' : 'synthetic comparison', true)
}

async function compare (opts, run) {
  const evaluated = await evaluate(opts, run)
  const { results } = evaluated
  const counts = { regression: 0, fixed: 0, existing: 0, unchanged: 0, newPass: 0, newFailure: 0, incomplete: 0 }
  for (const result of results) {
    for (const check of result.checks) counts[check.change]++
  }
  const exitCode = counts.incomplete ? 2 : counts.regression || counts.newFailure ? 1 : 0
  const credit = comparisonCredit([{ mode: evaluated.mode, suite: results[0].suite }], exitCode === 2)
  return { ...credit, ...evaluated, counts, exitCode }
}

const labels = {
  regression: 'Regression',
  fixed: 'Fixed',
  existing: 'Still failing',
  unchanged: 'Unchanged',
  newPass: 'New pass',
  newFailure: 'New failure',
  incomplete: 'Incomplete'
}

function score (side) {
  if (!side) return 'Not listed'
  const { pass, fail, skip, error } = side.counts
  if (error && !pass && !fail) return 'Incomplete'
  return pass + '/' + (pass + fail + skip + error)
}

function renderComparison (report, format) {
  if (format === 'json') return JSON.stringify(report, null, 2)
  const md = format === 'markdown'
  const escape = md ? escapeMarkdown : text => text
  const { mode, results, exitCode, counts } = report
  const title = mode === 'live' ? 'Vanilla server comparison' : 'Compatibility comparison · synthetic packets'
  const verdict = ['No new failures', 'New failures', 'Incomplete comparison'][exitCode]
  const summary = Object.keys(labels).filter(k => counts[k]).map(k => counts[k] + ' ' + ({
    regression: counts[k] === 1 ? 'regression' : 'regressions',
    newPass: 'passing in new coverage',
    newFailure: 'failing in new coverage'
  }[k] ?? labels[k].toLowerCase())).join(' · ')
  const lines = [(md ? '# ' : '') + title, '', (md ? '**' + verdict + '**' : verdict) + ' · ' + summary, '']
  const details = []
  const packages = new Set()
  lines.push(report.scope, '')
  if (report.excludedVersions.length) lines.push('Outside the matrix · ' + report.excludedVersions.join(', '), '')
  if (md) lines.push('| Java | Base | Candidate | Changed measured inputs |', '|---|---|---|---|')
  for (const result of results) {
    const { version, base, candidate, checks } = result
    if (result.installedPackages) packages.add(packageSummary(result))
    const sources = Object.keys({ ...base?.sources, ...candidate?.sources })
    const changed = sources.filter(k => base?.sources[k] !== candidate?.sources[k])
    const inputs = changed.map(k => {
      if ((mode === 'live' && k.startsWith('minecraft-data for ')) || k === 'Installed consumers' || k === 'Inventory packages') {
        const value = side => side.sources[k] ?? 'not recorded'
        return escape(k + ' (' + value(base) + ' → ' + value(candidate) + ')')
      }
      return escape(k === 'Data 1' ? 'Raw data' : k)
    }).join(', ')
    const scope = !base && !candidate ? 'Outside matrix' : !base ? 'New coverage' : !candidate ? 'Version dropped' : inputs || 'None'
    const row = [version, score(base), score(candidate), scope]
    lines.push(md ? '| ' + row.join(' | ') + ' |' : version + '  ' + row[1] + ' → ' + row[2] + '  ·  ' + scope)
    const evidence = side => side ? side.status.toUpperCase() + ' ' + escape(side.detail) : '—'
    for (const item of checks) {
      if (item.change === 'unchanged' || item.change === 'newPass') continue
      const cells = [version, escape(item.name), labels[item.change], evidence(item.base), evidence(item.candidate)]
      details.push(md ? '| ' + cells.join(' | ') + ' |' : cells[2] + '  ' + version + '  ' + cells[1] + '\n  ' + cells[3] + '\n  → ' + cells[4])
    }
  }
  for (const summary of packages) lines.push('', 'Installed versions · ' + escape(summary))
  if (details.length) {
    lines.push('')
    if (md) lines.push('| Java | Check | Result | Base | Candidate |', '|---|---|---|---|---|')
    lines.push(...details)
  }
  return finishReport(lines, format, report)
}

module.exports = { compare, renderComparison, evaluate, packageSummary, comparisonCredit }
