'use strict'

const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { test } = require('node:test')
const { mkdtempSync, writeFileSync, rmSync } = require('node:fs')
const { dirname, join } = require('node:path')
const { tmpdir } = require('node:os')
const { main } = require('../lib/cli.cjs')
const { listedVersions, run } = require('../lib/runner.cjs')
const { reportFor } = require('../lib/report.cjs')
const { versions, liveVersions } = require('../lib/versions.cjs')

const checkout = dirname(require.resolve('mineflayer/package.json'))

async function compare (base, candidate, ...flags) {
  let output = ''
  let error = ''
  const code = await main(['compare', '--base', base, '--candidate', candidate, ...flags], run, {
    log: text => { output += text },
    error: text => { error += text }
  })
  return { code, output, error }
}

function saved (t) {
  const dir = mkdtempSync(join(tmpdir(), 'compare reports '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return (before, after, format = 'json') => {
    const base = join(dir, 'base.json')
    const candidate = join(dir, 'candidate.json')
    writeFileSync(base, '\uFEFF' + JSON.stringify(before))
    writeFileSync(candidate, JSON.stringify(after))
    return compare(base, candidate, '--format', format)
  }
}

test('checkout comparison keeps pre-existing failures visible and selects only reviewed versions', async () => {
  const result = await compare(checkout, checkout, '--format', 'json')
  assert.equal(result.code, 0, result.error)
  const { results, counts } = JSON.parse(result.output)
  assert.deepEqual(results.map(r => r.version), ['1.21.4', '1.21.8', '1.21.11', '26.1'])
  assert.equal(counts.existing, 4)
  assert.equal(counts.regression, 0)
  assert.doesNotMatch(result.output, /node_modules/)
  assert.equal((await compare(checkout, checkout, '--version', '26.4')).code, 2)
  assert.equal((await compare('4263', checkout)).code, 2)
  assert.equal((await compare(checkout, checkout, '--version', '26.2')).code, 2)
  assert.match((await compare(checkout, checkout, '--version', '1.20.4')).error, /live --speed-only/)
})

test('older captures and invalid manifest values leave package changes unknown', async t => {
  const diff = saved(t)
  const current = reportFor(await run({ command: 'check', installed: checkout, version: '26.1' }))
  const older = { ...current, resolvedVersions: undefined }
  const result = await diff(older, current)
  assert.equal(result.code, 0)
  const [row] = JSON.parse(result.output).results
  assert.ok(row.installedPackages.every(p => p.base === null && p.changed === null))
  const legacy = JSON.parse((await diff(older, older)).output).results[0]
  assert.equal(legacy.installedPackages.length, 3)
  assert.ok(legacy.installedPackages.every(p => p.base === null && p.candidate === null && p.changed === null))
  const before = structuredClone(current)
  before.resolvedVersions['minecraft-protocol'] = 'file:/private/protocol'
  before.resolvedVersions.extra = 'private'
  const md = await diff(before, current, 'markdown')
  assert.match(md.output, /minecraft-protocol unknown → /)
  assert.doesNotMatch(md.output, /private/)
})

test('only the declared list can supply the exported testedVersions', () => {
  const version = "const testedVersions = ['26.1']\nmodule.exports = { testedVersions }"
  assert.deepEqual(listedVersions(version), ['26.1'])
  assert.equal(listedVersions('// ' + version), null)
  assert.equal(listedVersions(version.replace("['26.1']", "['26.1'].concat(other)")), null)
  assert.equal(listedVersions(version.replace('{ testedVersions }', '{ testedVersions: [] }')), null)
  assert.equal(listedVersions(version.replace('{ testedVersions }', '{ testedVersions, ...other }')), null)
  assert.equal(listedVersions(version + '\nmodule.exports.testedVersions = []'), null)
  assert.equal(listedVersions(version + '\ntestedVersions.pop()'), null)
})

test('a fix and a regression never cancel out, even when check order changes', async t => {
  const diff = saved(t)
  const base = await run({ command: 'check', installed: checkout, version: '26.1' })
  const candidate = structuredClone(base)
  const checks = candidate.rows[0].checks.reverse()
  Object.assign(checks.find(c => c.name === 'Off hand'), { status: 'pass', detail: 'Now swings' })
  Object.assign(checks.find(c => c.name === 'Main hand'), { status: 'fail', detail: 'Incorrect | event\nin /tmp/private/test.js' })
  const result = await diff(reportFor(base), reportFor(candidate))
  assert.equal(result.code, 1, result.error)
  const { counts } = JSON.parse(result.output)
  assert.equal(counts.fixed, 1)
  assert.equal(counts.regression, 1)
  const md = await diff(base, candidate, 'markdown')
  assert.match(md.output, /Incorrect \\\| event/)
  assert.doesNotMatch(md.output, /private/)
  assert.match(md.output, /Off hand \| Fixed/)
  assert.match(md.output, /Main hand \| Regression/)
})

test('invalid, partial and incomparable inputs fail closed', async t => {
  const diff = saved(t)
  const base = await run({ command: 'check', installed: checkout, version: '26.1' })
  for (const mutate of [
    r => { r.rows.push(r.rows[0]) },
    r => { r.rows[0].checks.pop() },
    r => { r.rows[0].checks.push(r.rows[0].checks[0]) },
    r => { r.rows[0].checks[1].status = 'skip' },
    r => { r.rows[0].checks[0].status = 'error' },
    r => { r.sources.Consumers = {} },
    r => { delete r.sources.Mineflayer },
    r => { r.exitCode = 0 },
    r => { r.mode = 'Offline demo · synthetic packets' }
  ]) {
    const changed = structuredClone(base)
    mutate(changed)
    assert.equal((await diff(changed, changed)).code, 2, String(mutate))
  }
  assert.equal((await diff(base, { ...base, version: '1.21.4' })).code, 2)
  assert.equal((await diff(base, { ...base, sources: { ...base.sources, Consumers: 'other versions' } })).code, 2)
})

test('installed checks require the selected suite and the actual consumer observations', async t => {
  const diff = saved(t)
  const opts = { command: 'check', installed: checkout, version: '26.1' }
  const pinned = await run(opts)
  const app = await run({ ...opts, runInstalled: true })
  assert.equal((await diff(app, app)).code, 0)
  assert.equal((await diff(pinned, app)).code, 2)
  for (const mutate of [
    r => { delete r.suite },
    r => { r.mode = pinned.mode },
    r => { delete r.sources['Installed consumers'] },
    r => { r.rows[0].checks = r.rows[0].checks.filter(c => c.name !== 'Installed registry') }
  ]) {
    const changed = structuredClone(app)
    mutate(changed)
    assert.equal((await diff(changed, changed)).code, 2, String(mutate))
  }

  // Simulate the extra 26.4 observations in a saved report.
  const checks = app.rows[0].checks
  const split = { name: 'Split-stack components', status: 'pass', detail: 'control' }
  checks.push(split)
  assert.equal((await diff(app, app)).code, 2)
  app.version = '26.4'
  checks.push({ name: 'Item component references', status: 'pass', detail: 'control' })
  const candidate = structuredClone(app)
  candidate.sources['Installed consumers'] = 'different installed packages'
  candidate.rows[0].checks.find(c => c.name === split.name).status = 'fail'
  const regression = await diff(app, candidate)
  assert.equal(regression.code, 1, regression.error)
  assert.equal(JSON.parse(regression.output).counts.regression, 1)
  split.status = 'skip'
  for (const [base, after] of [[app, candidate], [candidate, app], [app, app]]) {
    const result = await diff(base, after)
    assert.equal(result.code, 2)
    assert.equal(JSON.parse(result.output).counts.incomplete, 1)
  }
  checks.splice(checks.indexOf(split), 1)
  assert.match((await diff(app, app)).error, /Split-stack components/)
})

// Only the saved report contract is simulated here. No server is launched.
function liveReport (suite, version = '26.4') {
  const names = ['Spawn and tracking', 'Empty main-hand swing', 'Water potion shift-click']
  if (version !== '26.4') names.push('Empty off-hand swing')
  if (suite) names.push('Chunk loading', 'Movement', 'Entity metadata', 'Sneak controls', 'Inventory synchronization')
  if (suite === 'vanilla-v3') {
    names.push('Chest open and close', 'Chest transfer and reopen', 'Immediate sneak placement', 'Held sneak placement', 'Equip and place')
  }
  return {
    mode: 'live',
    version,
    suite,
    sources: {
      'Vanilla server SHA-1': liveVersions.get(version).sha1,
      ...(suite && { 'Live consumers': 'installed versions' }),
      Mineflayer: 'bot A',
      'minecraft-data': 'data A',
      'minecraft-protocol': 'protocol A',
      'Protocol and registries SHA-256': 'a'.repeat(64)
    },
    rows: [{
      name: 'Local vanilla',
      checks: names.map(name => ({ name, status: 'pass', detail: 'control' }))
    }]
  }
}

test('live comparisons require a matching suite and vanilla jar', async t => {
  const diff = saved(t)
  const reports = [liveReport(), liveReport('vanilla-v2'), liveReport('vanilla-v3')]
  for (const base of reports) {
    for (const candidate of reports) {
      const result = await diff(reportFor(base), candidate)
      assert.equal(result.code, base.suite === candidate.suite ? 0 : 2, result.error)
    }
  }
  const current = liveReport('vanilla-v3')
  for (const suite of [undefined, 'vanilla-v2', 'unknown']) {
    const mislabeled = { ...current, suite }
    assert.equal((await diff(mislabeled, mislabeled)).code, 2)
  }
  const badJar = liveReport('vanilla-v3')
  badJar.sources['Vanilla server SHA-1'] = versions.get('26.1').sha1
  assert.equal((await diff(current, badJar)).code, 2)
  const interrupted = liveReport('vanilla-v3')
  interrupted.rows[0].checks.pop()
  interrupted.rows[0].checks.push({ name: 'Live session', status: 'error', detail: 'Interrupted' })
  assert.match((await diff(interrupted, interrupted)).error, /Equip and place/)
  delete current.sources['Live consumers']
  assert.equal((await diff(current, current)).code, 2)
})

test('each live observation is required and can independently regress or be fixed', async t => {
  const diff = saved(t)
  for (const suite of [undefined, 'vanilla-v2', 'vanilla-v3']) {
    const base = liveReport(suite, '26.1')
    for (const [i, check] of base.rows[0].checks.entries()) {
      const changed = structuredClone(base)
      const checks = changed.rows[0].checks
      checks.splice(i, 1)
      const truncated = await diff(changed, changed)
      assert.equal(truncated.code, 2)
      assert.ok(truncated.error.includes(check.name), truncated.error)
      checks.push({ ...check, status: 'fail' })
      const regression = await diff(base, changed)
      assert.equal(regression.code, 1, regression.error)
      assert.equal(JSON.parse(regression.output).counts.regression, 1)
      const fixed = await diff(changed, base)
      assert.equal(fixed.code, 0, fixed.error)
      assert.equal(JSON.parse(fixed.output).counts.fixed, 1)
    }
  }
})

test('a split data import is visible in live comparisons without deciding the verdict', async t => {
  const diff = saved(t)
  const dir = mkdtempSync(join(tmpdir(), 'data alias '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  // A second package label wraps the same real data. Only the import changes.
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'minecraft-data', version: '0.0.0-test' }))
  writeFileSync(join(dir, 'index.js'), 'module.exports = require(' + JSON.stringify(require.resolve('minecraft-data')) + ')')
  function capture (split, override = '') {
    // Each fresh process gets the normal CommonJS imports and an empty cache.
    const output = execFileSync(process.execPath, ['-e', `
      const { createRequire, registerHooks } = require('node:module')
      const local = createRequire(require.resolve('mineflayer/package.json'))
      const [dir, split, override] = process.argv.slice(1)
      const url = require('node:url').pathToFileURL(require.resolve(dir)).href
      if (split) registerHooks({
        resolve (name, context, next) {
          return name === 'minecraft-data' && context.parentURL.includes('/' + split + '/')
            ? { url, shortCircuit: true } : next(name, context)
        }
      })
      const sources = require('./lib/live-data.cjs').observeData(local, override)
      require('mineflayer')
      local('prismarine-registry')('1.21.4')
      console.log(JSON.stringify(sources('1.21.4')))
    `, dir, split, override], { cwd: join(__dirname, '..'), encoding: 'utf8', windowsHide: true })
    assert.ok(!output.includes('node_modules') && !output.includes('data alias'))
    const report = liveReport('vanilla-v3', '1.21.4')
    Object.assign(report.sources, JSON.parse(output))
    return report
  }
  const aligned = capture('')
  const normal = aligned.sources['minecraft-data for Mineflayer']
  assert.match(normal, /^3\.120\.0 .*sneakUsesEntityAction=true .*actionId=mapper/)
  const alias = normal.replace('3.120.0', '0.0.0-test')
  for (const consumer of ['minecraft-protocol', 'prismarine-registry']) {
    const key = 'minecraft-data for ' + consumer
    assert.equal(aligned.sources[key], normal)
    const mixed = capture(consumer)
    assert.deepEqual(mixed.sources, { ...aligned.sources, [key]: alias })
    const result = await diff(aligned, mixed, 'text')
    assert.equal(result.code, 0, result.error)
    assert.ok(result.output.includes(key + ' (' + normal + ' → ' + alias + ')'))
  }
  const forced = capture('minecraft-protocol', dir)
  for (const consumer of ['Mineflayer', 'minecraft-protocol', 'prismarine-registry']) {
    assert.equal(forced.sources['minecraft-data for ' + consumer], alias)
  }
})

test('speed suites require exact complete coverage and matching suites', async t => {
  const diff = saved(t)
  const speedNames = require('../lib/live-speed.cjs').checkNames
  for (const version of ['1.20.4', '1.20.6', '1.21.1', '26.2', '1.21.4', '26.4']) {
    const speed = liveReport('vanilla-v3', version)
    speed.suite = 'vanilla-speed-v1'
    speed.sources['Physics entry SHA-256'] = 'b'.repeat(64)
    speed.rows[0].checks = speedNames.map(name => ({ name, status: 'pass', detail: 'control' }))
    assert.equal((await diff(speed, speed)).code, 0)
    const missing = structuredClone(speed)
    missing.rows[0].checks.pop()
    assert.equal((await diff(missing, missing)).code, 2)
    const crashed = structuredClone(speed)
    crashed.rows[0].checks = [{ name: 'Live setup', status: 'error', detail: 'entities.js failed on join' }]
    const incomplete = await diff(crashed, speed)
    assert.equal(incomplete.code, 2)
    const parsed = JSON.parse(incomplete.output).results[0]
    assert.equal(parsed.suite, speed.suite)
    assert.equal(parsed.candidate.counts.pass, 7)
    assert.equal(parsed.checks[0].base.detail, 'entities.js failed on join')
    delete crashed.sources['Physics entry SHA-256']
    assert.match((await diff(crashed, crashed)).error, /Missing source information/)
    const full = liveReport('vanilla-v3', version)
    full.suite = 'vanilla-v4'
    full.sources = speed.sources
    full.rows[0].checks.push(...speed.rows[0].checks)
    if (!['1.21.4', '26.4'].includes(version)) {
      assert.equal((await diff(full, full)).code, 2)
      continue
    }
    assert.equal((await diff(full, full)).code, 0)
    assert.equal((await diff(speed, full)).code, 2)
    const truncated = structuredClone(full)
    truncated.rows[0].checks.shift()
    assert.equal((await diff(truncated, truncated)).code, 2)
    const expanded = structuredClone(full)
    expanded.suite = 'vanilla-v5'
    expanded.sources['Inventory packages'] = 'installed inventory control'
    expanded.rows[0].checks.push({ name: 'Split-stack components', status: 'pass', detail: 'control' })
    const compared = await diff(expanded, expanded)
    assert.equal(compared.code, version === '26.4' ? 0 : 2, compared.error)
    if (version === '26.4') {
      assert.match(JSON.parse(compared.output).scope, /synthetic clicks/)
      assert.match(JSON.parse(compared.output).creditMarkdown, /synthetic checks and saved vanilla results/)
      assert.equal((await diff(full, expanded)).code, 2)
      const missing = structuredClone(expanded)
      delete missing.sources['Inventory packages']
      assert.match((await diff(missing, missing)).error, /Missing source information/)
      delete expanded.sources['Physics entry SHA-256']
      assert.match((await diff(expanded, expanded)).error, /Missing source information/)
      full.suite = 'vanilla-v5'
      assert.match((await diff(full, full)).error, /Split-stack components/)
    }
  }
})
