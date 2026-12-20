'use strict'

const { readFile, mkdir, readdir, writeFile, rename, unlink } = require('node:fs/promises')
const { dirname, join, resolve } = require('node:path')
const { randomUUID } = require('node:crypto')
const { evaluate, packageSummary, comparisonCredit } = require('./compare.cjs')
const { installedSuite } = require('./installed.cjs')
const { finishReport, clean, escapeMarkdown } = require('./report.cjs')
const { liveVersions } = require('./versions.cjs')
const { renderReviewHtml } = require('./review-html.cjs')
const { checkNames: speedCheckNames } = require('./live-speed.cjs')
const schemaVersion = 1

const labels = {
  regression: 'Regression',
  newFailure: 'New coverage failure',
  failure: 'Failure without a baseline',
  incomplete: 'Incomplete',
  existing: 'Still failing',
  fixed: 'Fixed',
  newPass: 'New passes',
  pass: 'Passed'
}
const titles = {
  clean: 'All candidate checks passed',
  existing_failures: 'Existing failures remain',
  attention: 'Failures need review',
  incomplete: 'Review incomplete'
}
const priority = ['regression', 'newFailure', 'failure', 'incomplete']

// Investigation starting points. The observations determine the result, never these hints.
function guidance (check, mode, kind) {
  if (kind === 'incomplete') {
    return {
      inspect: ['Test inputs and coverage'],
      next: check === 'Live setup'
        ? 'Check the recorded setup error and repeat the failed run. A successful run on the other side cannot establish a change by itself.'
        : 'Restore the missing input or check first. Keep the original error and avoid changing product behavior on this evidence alone.',
      verify: 'Repeat the affected case with the same version and suite. Confirm every required check ran.'
    }
  }
  let inspect, next
  if (mode === 'live' && check === 'Sprint speed') {
    inspect = ['mineflayer/lib/plugins/physics.js', 'minecraft-data entity_action mapping', 'prismarine-physics']
    next = 'If vanilla stayed at walking speed, check the sprint action sent to the server. If vanilla sprinted, check that physics applied the modifier exactly once.'
  } else if (mode === 'live' && speedCheckNames.includes(check)) {
    inspect = ['mineflayer/lib/plugins/entities.js', 'prismarine-physics', 'minecraft-data protocol and attribute definitions']
    next = 'Compare the received name or key with the value stored in bot.entity.attributes and the key physics reads. Check the server speed against the first step.'
  } else if (/swing|^(Main|Off) hand$/i.test(check)) {
    inspect = ['mineflayer/lib/plugins/entities.js', 'minecraft-data protocol definitions']
    next = 'Trace the decoded hand or animation value to the emitted event. Compare numeric and mapped inputs and check both hands where supported.'
  } else if (/sneak/i.test(check)) {
    inspect = ['mineflayer/lib/plugins/physics.js', 'mineflayer/lib/plugins/generic_place.js', 'minecraft-protocol', 'prismarine-registry']
    next = 'Compare the data loaded by each consumer. Check whether the server sees sneak before the click and sees the release before the next activation.'
  } else if (check === 'Installed registry') {
    inspect = ['mineflayer/lib/loader.js', 'mineflayer/lib/plugins', 'prismarine-registry', 'minecraft-data']
    next = 'Check which stage failed. Compare the data resolved by Mineflayer and its registry. If a plugin failed, check whether its dependencies load another registry by version.'
  } else if (check === 'Split-stack components') {
    inspect = ['mineflayer/lib/plugins/inventory.js', 'prismarine-windows', 'prismarine-item']
    next = 'Compare the item packages resolved by Mineflayer and prismarine-windows. Trace the component patches on both stacks and the cursor after each synthetic click.'
  } else if (/potion|component/i.test(check)) {
    inspect = ['node-minecraft-data/lib/loader.js', 'prismarine-registry', 'mineflayer/lib/plugins/inventory.js']
    next = 'Check potion registry lookups and component data first. For a live shift-click, compare the final server slot with the client slot.'
  } else if (/inventory|chest|equip|windows/i.test(check)) {
    inspect = ['mineflayer/lib/plugins/inventory.js', 'prismarine-windows']
    next = 'Trace the selected slot, window and item count through the operation. Check the server result before changing local prediction.'
  } else if (/^Mineflayer$|lookup|indexes|fixture/i.test(check)) {
    inspect = ['mineflayer/lib/version.js', 'minecraft-data/data/dataPaths.json', 'node-minecraft-data/lib/loader.js']
    next = 'Compare the declared release, protocol number and resolved data. Follow generated tables back to their source.'
  } else {
    inspect = [mode === 'live' ? 'Mineflayer gameplay and the corresponding vanilla observation' : 'Data loader and the named consumer']
    next = 'Reproduce the observed mismatch. Hold the bot or data revision constant and isolate the first differing input.'
  }
  const verify = mode === 'live'
    ? 'Capture a fresh vanilla run with the same server jar and suite. Compare it with the saved run and check for new failures.'
    : 'Rerun the same suite and version with the same pinned consumers. Compare all checks and confirm gameplay claims on vanilla.'
  return { inspect, next, verify }
}

// Templates never include paths or arbitrary command fragments from report data.
function captureArgs (r, side) {
  if (!side || r.mode === 'input') return null
  const args = [r.mode, '--version', r.version, '--format', 'json']
  if (r.mode === 'live') {
    if (r.suite === 'vanilla-speed-v1') args.push('--speed-only')
    args.push('--mineflayer', 'BOT_DIR', '--server-jar', 'SERVER_JAR', '--eula-file', 'EULA_FILE')
    if (side.sources['minecraft-data'] === 'local override') args.push('--minecraft-data', 'LOADER_DIR')
  } else if (side.installed) {
    args.push('--installed', 'BOT_DIR')
    if (r.suite === installedSuite) args.push('--run-installed')
  } else {
    args.push('--mineflayer', 'BOT_SOURCE', '--minecraft-data', 'DATA_SOURCE')
    if (!side.sources.Loader?.startsWith('minecraft-data@')) args.push('--node-minecraft-data', 'LOADER_SOURCE')
  }
  return args
}

// A setup error can leave every subsequent probe missing. Keep each outcome in
// the full report and hand off the cause once, with the unavailable checks.
function actionable (result) {
  const incomplete = result.checks.filter(c => c.change === 'incomplete')
  if (result.base && !result.candidate) {
    return [{
      name: 'Version coverage',
      change: 'incomplete',
      base: null,
      candidate: { status: 'error', detail: 'The candidate no longer lists this version.' },
      blocked: incomplete.map(c => c.name)
    }]
  }
  const firstError = incomplete.find(c => c.base?.status === 'error' || c.candidate?.status === 'error')
  if (!firstError) return result.checks
  const missing = incomplete.filter(c => (!c.base && ['pass', 'fail'].includes(c.candidate?.status)) ||
    (!c.candidate && ['pass', 'fail'].includes(c.base?.status)))
  return result.checks.filter(c => !missing.includes(c)).map(c =>
    c === firstError ? { ...c, blocked: missing.map(m => m.name) } : c)
}

function queue (results) {
  const groups = new Map()
  for (const r of results) {
    const sources = { base: r.base?.sources ?? null, candidate: r.candidate?.sources ?? null }
    const changedInputs = sources.base && sources.candidate
      ? Object.keys({ ...sources.base, ...sources.candidate }).filter(k => sources.base[k] !== sources.candidate[k])
      : []
    for (const { name, change, base, candidate, blocked } of actionable(r)) {
      if (!priority.includes(change)) continue
      const id = [r.mode, change, name.toLowerCase().replace(/[^a-z0-9]+/g, '-')].join('.')
      if (!groups.has(id)) {
        const credit = comparisonCredit([{ mode: name === 'Split-stack components' ? 'check' : r.mode }], change === 'incomplete')
        groups.set(id, { schemaVersion, ...credit, id, kind: change, check: name, mode: r.mode, ...guidance(name, r.mode, change), observations: [] })
      }
      groups.get(id).observations.push({
        case: r.case,
        version: r.version,
        suite: r.suite,
        scope: r.scope,
        base,
        candidate,
        blocked,
        changedInputs,
        installedPackages: r.installedPackages,
        sources,
        suppliedRevisions: r.suppliedRevisions,
        captureArgs: { base: captureArgs(r, r.base), candidate: captureArgs(r, r.candidate) }
      })
    }
  }
  return [...groups.values()].sort((a, b) => priority.indexOf(a.kind) - priority.indexOf(b.kind))
}

async function readMatrix (file) {
  let matrix
  try {
    matrix = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''))
  } catch {
    throw Error('Cannot read the review matrix as JSON.')
  }
  if (!Array.isArray(matrix?.cases) || !matrix.cases.length || Object.keys(matrix).length !== 1) {
    throw Error('Expected a nonempty cases array in the review matrix.')
  }
  const names = new Set()
  return matrix.cases.map((entry, index) => {
    const path = value => {
      if (typeof value !== 'string' || !value.trim() || /^\w+:\/\//.test(value)) throw Error('Expected a local path in case ' + (index + 1))
      return resolve(dirname(file), value)
    }
    if (!entry || typeof entry.name !== 'string' || !/^[a-z0-9][a-z0-9 ._()-]{0,79}$/i.test(entry.name) ||
        entry.name.trim() !== entry.name || names.has(entry.name) || Object.keys(entry).some(k => !['name', 'base', 'candidate', 'version', 'revisions'].includes(k))) {
      throw Error('Check the unique name and fields of review case ' + (index + 1))
    }
    names.add(entry.name)
    const version = entry.version === undefined ? 'all' : entry.version
    if (version !== 'all' && !liveVersions.has(version)) throw Error('Unsupported version in case ' + entry.name)
    const refs = entry.revisions
    if (refs !== undefined && (!refs || typeof refs !== 'object' || Array.isArray(refs) ||
        Object.entries(refs).some(([k, list]) => !['base', 'candidate', 'shared'].includes(k) ||
          !Array.isArray(list) || list.some(v => typeof v !== 'string' || !/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/i.test(v))))) {
      throw Error('Expected owner/repository@full-sha revisions for case ' + entry.name)
    }
    return { name: entry.name, candidate: path(entry.candidate), base: entry.base === undefined ? undefined : path(entry.base), version, refs }
  })
}

function problem (name, version, error) {
  return {
    case: name,
    version: liveVersions.has(version) ? version : 'unknown',
    mode: 'input',
    suite: null,
    scope: 'No validated result for this case.',
    base: null,
    candidate: null,
    checks: [{ name: 'Input validation', change: 'incomplete', base: null, candidate: { status: 'error', detail: clean(error.message) } }]
  }
}

async function collect (opts, run) {
  const results = []
  let cases
  try {
    cases = opts.matrix ? await readMatrix(opts.matrix) : [{ ...opts, name: opts.base ? 'Comparison' : 'Candidate' }]
  } catch (error) {
    return [problem('Matrix', null, error)]
  }
  for (const item of cases) {
    try {
      const { mode, scope, excludedVersions, results: rows } = await evaluate(item, run)
      for (const row of rows) {
        const checks = row.checks.map(check => {
          const normalized = item.base ? { unchanged: 'pass' } : { newPass: 'pass', newFailure: 'failure' }
          const change = normalized[check.change] ?? check.change
          if (!Object.hasOwn(labels, change)) throw Error('Unknown comparison result.')
          // A different symptom merits a look even when the same check still
          // fails. Timing and IDs can vary, so this alone never adds a task.
          if (change === 'existing' && check.base.detail !== check.candidate.detail) {
            return { ...check, change, detailChanged: true }
          }
          return { ...check, change }
        })
        results.push({ case: item.name, mode, scope, excludedVersions, suppliedRevisions: item.refs, ...row, checks })
      }
    } catch (error) {
      results.push(problem(item.name, error.reportVersion ?? item.version, error))
    }
  }
  return results
}

function renderSummary (review, format = 'text') {
  const md = format === 'markdown'
  const esc = md ? escapeMarkdown : s => s
  const lines = [(md ? '## ' : '') + titles[review.verdict], '', review.summary, '']
  for (const scope of new Set(review.results.map(r => r.scope))) lines.push(scope)
  const excluded = new Set(review.results.flatMap(r => r.excludedVersions ?? []))
  if (excluded.size) lines.push(excluded.size + ' declared releases outside the matrix. See review.json for the list.')
  lines.push('')
  for (const r of review.results) {
    const counts = r.candidate?.counts
    const score = counts && !counts.error
      ? counts.pass + '/' + (counts.pass + counts.fail + counts.skip) + ' candidate checks passed'
      : 'Incomplete'
    lines.push('- ' + esc(r.case) + ' · ' + r.version + ' · ' + r.mode + ' · ' + score)
    if (r.installedPackages) lines.push('  - Installed versions · ' + esc(packageSummary(r)))
    for (const c of r.checks) {
      if (['existing', 'fixed'].includes(c.change)) lines.push('  - ' + labels[c.change] + ' · ' + esc(c.name))
      if (c.detailChanged) lines.push('    - Detail changed · ' + esc(c.base.detail) + ' → ' + esc(c.candidate.detail))
    }
  }
  if (review.tasks.length) lines.push('', (md ? '### ' : '') + 'Review queue', '')
  for (const [i, task] of review.tasks.entries()) {
    lines.push((i + 1) + '. ' + esc(task.check) + ' · ' + labels[task.kind])
    for (const o of task.observations) {
      const detail = o.base?.status === 'error' ? 'Base error · ' + o.base.detail : o.candidate?.detail || 'Missing candidate check'
      lines.push('   - ' + esc(o.case) + ' · ' + o.version + ' · ' + esc(detail))
      if (o.blocked?.length) lines.push('   - Blocked · ' + o.blocked.map(esc).join(', '))
    }
    lines.push('   - ' + esc(task.next))
  }
  lines.push('', 'Open index.html for evidence or give tasks.json to a reviewer. Full results are in review.json.')
  return finishReport(lines, format, review)
}

async function review (opts, run) {
  const results = await collect(opts, run)
  const counts = Object.fromEntries(Object.keys(labels).map(key => [key, 0]))
  for (const r of results) for (const c of r.checks) counts[c.change]++
  const tasks = queue(results)
  const exitCode = counts.incomplete ? 2 : tasks.length ? 1 : 0
  const verdict = exitCode === 2 ? 'incomplete' : exitCode === 1 ? 'attention' : counts.existing ? 'existing_failures' : 'clean'
  const passed = counts.pass + counts.fixed + counts.newPass
  const total = Object.values(counts).reduce((a, b) => a + b)
  const summary = [
    counts.incomplete === total ? 'No conclusive results' : passed + '/' + total + ' passed',
    counts.regression && counts.regression + (counts.regression === 1 ? ' regression' : ' regressions'),
    counts.newFailure && counts.newFailure + ' failing in new coverage',
    counts.failure && counts.failure + ' failing without a baseline',
    counts.existing && counts.existing + ' still failing',
    counts.fixed && counts.fixed + ' fixed',
    counts.newPass && counts.newPass + ' passing in new coverage',
    counts.incomplete && counts.incomplete + ' incomplete'
  ].filter(Boolean).join(' · ')
  const context = results.flatMap(r => r.checks.filter(c => ['fixed', 'existing'].includes(c.change))
    .map(c => ({
      case: r.case,
      version: r.version,
      check: c.name,
      change: c.change,
      ...(c.detailChanged && { detailChanged: true, before: c.base.detail, after: c.candidate.detail })
    })))
  const coverage = results.map(r => ({
    case: r.case,
    version: r.version,
    mode: r.mode,
    suite: r.suite,
    scope: r.scope,
    installedPackages: r.installedPackages,
    checks: r.checks.map(c => c.name),
    excludedVersions: r.excludedVersions ?? []
  }))
  const handoff = {
    schemaVersion,
    ...comparisonCredit(results, exitCode === 2),
    verdict,
    exitCode,
    summary,
    counts,
    coverage,
    context,
    tasks
  }
  const report = { ...handoff, results }
  const out = opts.out ?? 'reports'
  await mkdir(out, { recursive: true })
  const files = {
    'summary.md': renderSummary(report, 'markdown'),
    'index.html': renderReviewHtml(report),
    'tasks.json': JSON.stringify(handoff, null, 2),
    'review.json': JSON.stringify(report, null, 2)
  }
  // Refuse to replace a user's own index page, summary or data file.
  const existing = await readdir(out)
  if (existing.some(name => Object.hasOwn(files, name.toLowerCase()))) {
    let previous
    try {
      previous = JSON.parse(await readFile(join(out, 'review.json'), 'utf8'))
    } catch {}
    if (previous?.schemaVersion !== 1 || !previous.toolVersion || !Array.isArray(previous.results) || !Array.isArray(previous.tasks)) {
      throw Error('Output would replace unrelated files. Select a separate directory with --out.')
    }
  }
  for (const [name, contents] of Object.entries(files)) {
    const temp = join(out, randomUUID() + '.tmp')
    await writeFile(temp, contents + '\n', { flag: 'wx' })
    try {
      await rename(temp, join(out, name))
    } catch (error) {
      await unlink(temp)
      throw error
    }
  }
  return report
}

module.exports = { review, renderSummary }
