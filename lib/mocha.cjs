'use strict'

const { win32 } = require('node:path')
const { isDeepStrictEqual } = require('node:util')
const { toolCredit, finishReport, clean, escapeMarkdown } = require('./report.cjs')

const scope = 'Local Mocha JSON for one file. The caller identifies the release and filters. Hosted CI execution is unverified.'
const label = value => typeof value === 'string' && value.trim() && !/[\r\n]/.test(value)
// Never compare sanitized titles. Reject path-bearing labels instead of
// merging distinct tests whose names would redact to the same string.
const publicLabel = value => label(value) && clean(value) === value.replace(/\s+/g, ' ').trim()

function readReport (raw, files) {
  const counts = {}
  for (const key of ['tests', 'passes', 'failures', 'pending']) {
    if (!Array.isArray(raw?.[key]) || raw.stats?.[key] !== raw[key].length) {
      throw Error('Missing Mocha ' + key + ' or inconsistent stats.')
    }
    counts[key] = raw[key].length
  }

  // The JSON reporter emits each ended test twice. Hook failures occur
  // only in failures, and retried tests carry only the final attempt.
  const remaining = Map.groupBy(raw.tests, row => row?.fullTitle)
  const duplicates = [...remaining.keys()].filter(title => remaining.get(title).length > 1)
  const hooks = []
  const outcomes = []
  let retries = 0
  for (const [key, status] of [['passes', 'pass'], ['failures', 'fail'], ['pending', 'pending']]) {
    for (const row of raw[key]) {
      const { fullTitle, title, file, currentRetry, err } = row ?? {}
      if (!publicLabel(fullTitle) || !label(title) || !fullTitle.endsWith(title) ||
          !Number.isSafeInteger(currentRetry) || currentRetry < 0 ||
          !err || typeof err !== 'object' || Array.isArray(err) ||
          (Object.keys(err).length > 0) !== (status === 'fail')) {
        throw Error('Invalid Mocha ' + status + ' record.')
      }
      if (file !== undefined) {
        if (!label(file) || !win32.basename(file)) throw Error('Invalid Mocha filename.')
        files.add(win32.normalize(file))
      }
      const rows = remaining.get(fullTitle)
      if (!rows && status === 'fail' && /^"(before|after) (all|each)" hook\b/.test(title)) {
        hooks.push(fullTitle)
        continue
      }
      const index = rows?.findIndex(test => isDeepStrictEqual(test, row)) ?? -1
      if (index < 0) throw Error('Mocha outcome disagrees with the test list.')
      rows.splice(index, 1)
      retries += currentRetry
      outcomes.push({ fullTitle, status, currentRetry })
    }
  }
  if (outcomes.length !== counts.tests) throw Error('Missing Mocha test outcome.')
  return { counts, outcomes, duplicates, hooks, retries }
}

function readSide (input, version) {
  if (input?.version !== undefined && input.version !== version) throw Error('Mocha versions differ.')
  if (!Array.isArray(input?.filtered) || !input.filtered.length) throw Error('Supply at least one filtered Mocha run.')
  const files = new Set()
  const tests = readReport(input.tests, files)
  const titles = new Set(tests.outcomes.map(test => test.fullTitle))
  const selected = new Set()
  const filters = new Set()
  const filtered = input.filtered.map(run => {
    const grep = run?.grep
    const delimited = label(grep) && /^\/[^/]+\/[gimy]{0,4}$/.test(grep)
    if ((!publicLabel(grep) && !delimited) || filters.has(grep)) throw Error('Invalid or duplicate Mocha filter.')
    filters.add(grep)
    const report = readReport(run.report, files)
    for (const { fullTitle } of report.outcomes) {
      if (!titles.has(fullTitle)) throw Error('Filtered title absent from the unfiltered Mocha run.')
      selected.add(fullTitle)
    }
    return { grep, report }
  })
  if (files.size > 1) throw Error('Capture one Mocha file per side.')
  const recorded = [...files][0]
  const { suite, testSha256 } = input
  if (suite !== undefined && (!label(suite) || win32.parse(suite).root || /(^|[\\/])\.\.([\\/]|$)/.test(suite) ||
      (recorded && !('\\' + recorded).endsWith('\\' + win32.normalize(suite))))) {
    throw Error('Use the relative Mocha suite path matching this capture.')
  }
  if (testSha256 !== undefined && (!label(testSha256) || !/^[a-f0-9]{64}$/.test(testSha256))) {
    throw Error('Invalid Mocha test SHA-256.')
  }
  const file = recorded || suite ? win32.basename(recorded ?? suite) : null
  const unselected = [...titles].filter(title => !selected.has(title))
  return { file, suite, testSha256, tests, filtered, selected: selected.size, unselected }
}

function statuses (report) {
  const index = new Map()
  for (const { fullTitle, status, currentRetry } of report.outcomes) {
    index.set(fullTitle, currentRetry && status === 'pass' ? 'pass after retry' : status)
  }
  for (const title of report.duplicates) index.set(title, 'duplicate')
  return index
}

function change (before, after, paired) {
  if (!after || (paired && !before)) return 'missing'
  const measured = status => status === 'pass' || status === 'fail'
  if (!measured(after) || (paired && !measured(before))) return 'incomplete'
  if (!paired) return 'observed'
  if (before === 'fail') return after === 'fail' ? 'existing' : 'fixed'
  return after === 'fail' ? 'regression' : 'unchanged'
}

function describe (side) {
  const { tests, passes } = side.tests.counts
  const filters = side.filtered.length === 1 ? 'by “' + side.filtered[0].grep + '”' : 'across ' + side.filtered.length + ' filters'
  const coverage = side.filtered.some(run => run.report.hooks.length) ? 'recorded' : 'selected'
  return passes + '/' + tests + ' passed unfiltered · ' + side.selected + '/' +
    (side.selected + side.unselected.length) + ' titles ' + coverage + ' ' + filters
}

function evaluateMocha (input) {
  const { version } = input
  if (!label(version) || !/^\d+\.\d+(?:\.\d+)?$/.test(version)) throw Error('Specify a Java release for the Mocha evidence.')
  const candidate = readSide(input.candidate, version)
  const base = input.base === undefined ? null : readSide(input.base, version)
  if (base?.file && candidate.file && base.file !== candidate.file) throw Error('Mocha filenames differ.')
  if (base?.suite && candidate.suite && win32.normalize(base.suite) !== win32.normalize(candidate.suite)) {
    throw Error('Mocha suite paths differ.')
  }
  const runs = side => new Map([[null, side.tests], ...side.filtered.map(({ grep, report }) => [grep, report])])
  const previous = base && runs(base)
  const current = runs(candidate)
  if (previous && (previous.size !== current.size || [...current.keys()].some(k => !previous.has(k)))) {
    throw Error('Use the same Mocha filters on both sides.')
  }
  let incomplete = !candidate.tests.counts.tests || (base && !base.tests.counts.tests)
  const changes = new Set()
  const comparisons = []
  for (const [grep, report] of current) {
    const left = previous?.get(grep)
    if (report.hooks.length || left?.hooks.length) incomplete = true
    const before = left ? statuses(left) : new Map()
    const after = statuses(report)
    const checks = []
    for (const fullTitle of new Set([...before.keys(), ...after.keys()])) {
      const from = before.get(fullTitle) ?? null
      const to = after.get(fullTitle) ?? null
      const result = change(from, to, !!base)
      checks.push({ fullTitle, base: from, candidate: to, change: result })
      if (result === 'missing' || result === 'incomplete') incomplete = true
      if (result === 'regression' || result === 'existing' || result === 'fixed') changes.add(result)
      if (!base && to === 'fail') changes.add('failure')
    }
    comparisons.push({ grep, checks })
  }
  const gap = candidate.unselected.length > 0 && !candidate.filtered.some(run => run.report.hooks.length)
  const failure = changes.has('failure') || changes.has('regression')
  const exitCode = incomplete ? 2 : gap || failure ? 1 : 0
  const changed = base?.testSha256 && candidate.testSha256 && candidate.testSha256 !== base.testSha256
  const summary = [
    'Local Mocha', version, candidate.suite ?? candidate.file, describe(candidate),
    incomplete && 'incomplete evidence', gap && 'selection gap',
    failure && (base ? 'regression' : 'failure observed'), changes.has('fixed') && 'failure fixed',
    changes.has('existing') && 'existing failure', changed && 'supplied test hashes differ'
  ].filter(Boolean).join(' · ')
  return { ...toolCredit('local Mocha results', !incomplete), version, scope, summary, exitCode, candidate, base, comparisons }
}

function renderMocha (report, format = 'markdown') {
  const { summary, scope, candidate, base, comparisons } = report
  const esc = escapeMarkdown
  const lines = ['**' + esc(summary) + '**', '', scope, '']
  if (base) lines.push('Base · ' + esc(describe(base)), '')
  for (const [name, side] of [['Candidate', candidate], ['Base', base]]) {
    if (!side) continue
    const groups = new Map()
    for (const { grep, report } of [{ grep: null, report: side.tests }, ...side.filtered]) {
      const { tests, passes, pending, failures } = report.counts
      const score = tests + (report.hooks.length ? ' recorded' : ' selected') + ' · ' + passes + ' passed · ' +
        failures + ' failed · ' + pending + ' pending · ' + report.retries + (report.retries === 1 ? ' retry' : ' retries')
      if (!groups.has(score)) groups.set(score, [])
      groups.get(score).push(grep === null ? 'unfiltered' : esc(grep))
      for (const hook of report.hooks) lines.push('- ' + name + ' · ' + esc(grep ?? 'unfiltered') + ' · failed hook · ' + esc(hook))
    }
    for (const [score, filters] of groups) lines.push('- ' + name + ' · ' + filters.join(', ') + ' · ' + score)
    if (side.unselected.length) {
      const examples = side.unselected.slice(0, 3).map(esc).join(', ')
      lines.push('- ' + name + ' · absent from all filtered results · ' + examples + (side.unselected.length > 3 ? ' …' : ''))
    }
  }
  for (const { grep, checks } of comparisons) {
    for (const check of checks) {
      if (check.change === 'unchanged' || (!base && check.candidate === 'pass')) continue
      const before = base ? (check.base ?? 'missing') + ' → ' : ''
      lines.push('- ' + esc(grep ?? 'unfiltered') + ' · ' + esc(check.fullTitle) + ' · ' + check.change + ' · ' + before + (check.candidate ?? 'missing'))
    }
  }
  return finishReport(lines, format, report)
}

module.exports = { evaluateMocha, renderMocha }
