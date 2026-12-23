'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { dirname, join } = require('node:path')
const { tmpdir } = require('node:os')
const { main } = require('../lib/cli.cjs')
const { reportFor } = require('../lib/report.cjs')
const { run } = require('../lib/runner.cjs')

const pinned = join(__dirname, '../examples/live/pinned-26.4.json')
const control = join(__dirname, '../examples/live/loader-476-parent-1358-26.4.json')
const checkout = dirname(require.resolve('mineflayer/package.json'))
const json = path => JSON.parse(readFileSync(path, 'utf8'))

function workspace (t) {
  const dir = mkdtempSync(join(tmpdir(), 'compat review '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const out = join(dir, 'output')
  const save = (name, value) => {
    const path = join(dir, name)
    writeFileSync(path, JSON.stringify(value))
    return path
  }
  async function review (...args) {
    let result
    const exit = await main(['review', ...args, '--out', out, '--format', 'json'], undefined, {
      log: line => { result = JSON.parse(line) },
      error: assert.fail
    })
    const { results, ...tasks } = result
    assert.equal(result.exitCode, exit)
    assert.deepEqual(json(join(out, 'review.json')), result)
    assert.deepEqual(json(join(out, 'tasks.json')), tasks)
    assert.equal(Object.values(result.counts).reduce((a, b) => a + b), results.flatMap(r => r.checks).length)
    assert(readFileSync(join(out, 'summary.md'), 'utf8').includes(result.summary))
    assert(readFileSync(join(out, 'index.html'), 'utf8').includes(result.summary))
    assert(!JSON.stringify(result).includes('compat review '))
    return result
  }
  return { out, save, review }
}

test('a failed live join keeps one actionable task, both sources and the speed-only retry', async t => {
  const { review, save } = workspace(t)
  const report = json(pinned)
  report.suite = 'vanilla-speed-v1'
  report.sources['Physics entry SHA-256'] = 'a'.repeat(64)
  report.rows[0].checks = [{ name: 'Live setup', status: 'error', detail: 'Join failed' }]
  const crashed = save('crashed.json', reportFor(report))
  report.rows[0].checks = require('../lib/live-speed.cjs').checkNames.map(name => ({ name, status: 'pass', detail: 'control' }))
  const passed = save('passed.json', reportFor(report))
  for (const [base, candidate] of [[crashed, passed], [passed, crashed]]) {
    const r = await review('--base', base, '--candidate', candidate)
    assert.equal(r.exitCode, 2)
    assert.equal(r.tasks.length, 1)
    assert.equal(r.tasks[0].check, 'Live setup')
    const [obs] = r.tasks[0].observations
    assert.equal(obs.blocked.length, 7)
    for (const side of ['base', 'candidate']) {
      assert.deepEqual(obs.sources[side], report.sources)
      assert.ok(obs.captureArgs[side].includes('--speed-only'))
    }
  }
})

test('the saved vanilla example attributes both regressions to the diagnostic substitution', async t => {
  const { review, out } = workspace(t)
  const r = await review('--matrix', join(__dirname, '../examples/review.json'))
  assert.equal(r.verdict, 'attention')
  assert.equal(r.exitCode, 1)
  assert.match(r.summary, /24\/26 passed · 2 regressions/)
  const [intended, diagnostic] = r.results
  assert.match(intended.case, /loader 476.*intended data 1359/)
  assert.match(diagnostic.case, /loader 476.*substituted data 1358.*diagnostic control/)
  assert.deepEqual(r.coverage.map(c => c.case), [intended.case, diagnostic.case])
  const { prs } = require('../examples/prs-26.4.json')
  const loader = prs.find(pr => pr.repo === 'node-minecraft-data' && pr.number === 476)
  const data = prs.find(pr => pr.repo === 'minecraft-data' && pr.number === 1359)
  assert.equal(loader.pins['minecraft-data'], data.head)
  const summary = readFileSync(join(out, 'summary.md'), 'utf8')
  const html = readFileSync(join(out, 'index.html'), 'utf8').split('<script')[0]
  const { name, version, homepage } = require('../package.json')
  const release = version.includes('-dev.') ? homepage : homepage + '/tree/v' + version
  assert.equal(r.toolVersion, version)
  assert.equal(r.toolName, name)
  assert.equal(r.toolUrl, release)
  assert.equal(r.creditMarkdown, 'Verified by [' + name + ' v' + version + '](' + release + ') · saved vanilla results')
  assert.ok(summary.trimEnd().endsWith(r.creditMarkdown))
  assert.ok(html.includes('Verified by <a href="' + release + '">' + name + ' v' + version + '</a> · saved vanilla results'))
  assert.equal(JSON.parse(readFileSync(join(out, 'tasks.json'))).creditMarkdown, r.creditMarkdown)
  assert.equal(summary.split(release).length, 2)
  assert(summary.includes('[' + name + ' v' + version + '](' + release + ')'))
  assert(html.includes('href="' + release + '"'))
  for (const [result, revision, passes] of [[intended, data.head, 13], [diagnostic, data.base, 11]]) {
    assert.deepEqual(result.suppliedRevisions.candidate, [
      'PrismarineJS/node-minecraft-data@' + loader.head,
      'PrismarineJS/minecraft-data@' + revision
    ])
    assert.equal(result.base.counts.pass, 13)
    assert.equal(result.candidate.counts.pass, passes)
    assert(summary.includes(result.case + ' · 26.4 · live · ' + passes + '/13'))
    assert(html.includes(result.case))
  }
  assert.deepEqual(r.tasks.map(q => q.check), ['Empty main-hand swing', 'Water potion shift-click'])
  for (const task of r.tasks) {
    assert.equal(task.toolVersion, version)
    assert.equal(task.toolName, name)
    assert.equal(task.toolUrl, release)
    assert.equal(task.creditMarkdown, r.creditMarkdown)
    const [o] = task.observations
    assert.equal(o.case, diagnostic.case)
    assert.equal(o.base.status, 'pass')
    assert.equal(o.candidate.status, 'fail')
    assert.equal(o.suite, 'vanilla-v3')
    assert(o.changedInputs.includes('minecraft-data'))
    assert(o.sources.candidate['Vanilla server SHA-1'])
    assert.deepEqual(o.suppliedRevisions, diagnostic.suppliedRevisions)
    assert(o.captureArgs.candidate.includes('--minecraft-data'))
    assert(!o.captureArgs.base.includes('--minecraft-data'))
    assert(task.verify && task.inspect.length && task.next)
  }
})

test('a passing saved candidate reports the checks that ran', async t => {
  const { review } = workspace(t)
  const clean = await review('--candidate', pinned)
  assert.equal(clean.verdict, 'clean')
  assert.equal(clean.counts.pass, 13)
  assert.equal(clean.coverage[0].checks.length, 13)
  assert.equal(clean.coverage[0].mode, 'live')
  assert(!clean.coverage[0].checks.includes('Empty off-hand swing'))
  assert.equal(clean.exitCode, 0)
  assert.deepEqual(clean.tasks, [])
})

test('a fix and a continuing failure with changed detail stay visible without creating tasks', async t => {
  const { review, save, out } = workspace(t)
  const unchanged = await review('--base', control, '--candidate', control)
  assert.equal(unchanged.counts.existing, 2)
  assert(!unchanged.context.some(c => c.detailChanged))
  const candidate = json(control)
  const checks = candidate.rows[0].checks
  const swing = checks.find(c => c.name === 'Empty main-hand swing')
  const before = swing.detail
  swing.detail = 'No swing event'
  const potion = json(pinned).rows[0].checks.find(c => c.name === 'Water potion shift-click')
  Object.assign(checks.find(c => c.name === potion.name), potion)
  const r = await review('--base', control, '--candidate', save('partial-fix.json', reportFor(candidate)))
  assert.equal(r.verdict, 'existing_failures')
  assert.equal(r.exitCode, 0)
  assert.deepEqual(r.tasks, [])
  assert.equal(r.counts.fixed, 1)
  assert.equal(r.counts.existing, 1)
  assert.deepEqual(r.context.map(c => [c.check, c.change]), [[swing.name, 'existing'], [potion.name, 'fixed']])
  const changed = r.context.filter(c => c.detailChanged)
  assert.deepEqual(changed.map(c => c.check), [swing.name])
  assert.equal(changed[0].before, before)
  assert.equal(changed[0].after, swing.detail)
  for (const file of ['summary.md', 'index.html']) assert.match(readFileSync(join(out, file), 'utf8'), /Detail changed/)
})

test('one installed checkout groups the same failing check across versions and reports scope', async t => {
  const { review } = workspace(t)
  const r = await review('--candidate', checkout)
  assert.equal(r.exitCode, 1)
  assert.equal(r.tasks.length, 1)
  assert.equal(r.tasks[0].kind, 'failure')
  assert.equal(r.tasks[0].mode, 'check')
  assert.equal(r.tasks[0].observations.length, 4)
  assert(r.tasks[0].observations.every(o => o.captureArgs.candidate.includes('--installed')))
  assert(r.tasks[0].observations.every(o => !o.captureArgs.candidate.includes('--run-installed')))
  assert.deepEqual(r.tasks[0].observations[0].installedPackages, r.results[0].installedPackages)
  assert.ok(r.results[0].installedPackages.every(p => p.base === null && p.changed === null))
  assert.equal(r.results[0].base, null)
  assert(r.results[0].excludedVersions.includes('1.21.5'))
  assert.match(r.results[0].scope, /Synthetic/)
  const narrow = await review('--candidate', checkout, '--version', '1.21.4')
  assert.equal(narrow.tasks[0].id, r.tasks[0].id)
  assert.equal(narrow.tasks[0].observations.length, 1)
})

test('a missing pinned dataset preserves the installed failure and unmeasured split in review', async t => {
  const { review, save } = workspace(t)
  const app = await run({ command: 'check', version: '26.4', installed: checkout, runInstalled: true })
  const r = await review('--candidate', save('app.json', reportFor(app)))
  assert.equal(r.exitCode, 2)
  const [result] = r.results
  assert.equal(result.suite, 'installed-v1')
  assert.equal(result.installedPackages.find(p => p.name === 'mineflayer').candidate, require('mineflayer/package.json').version)
  assert.deepEqual(result.checks.map(c => c.candidate.status), ['fail', 'error', 'fail', 'skip'])
  const failure = r.tasks.find(t => t.check === 'Installed registry')
  assert.ok(failure.observations[0].captureArgs.candidate.includes('--run-installed'))
})

test('saved installed-plugin failures retain the opt-in recapture for both sides', async t => {
  const { review, save } = workspace(t)
  const app = await run({ command: 'check', version: '26.1', installed: checkout, runInstalled: true })
  const base = save('base.json', reportFor(app))
  const registry = app.rows[0].checks.find(c => c.name === 'Installed registry')
  Object.assign(registry, { status: 'fail', detail: 'Registry lookup failed' })
  const r = await review('--base', base, '--candidate', save('candidate.json', reportFor(app)))
  assert.equal(r.exitCode, 1)
  const [task] = r.tasks
  assert.equal(task.check, registry.name)
  const [obs] = task.observations
  assert.equal(obs.suite, 'installed-v1')
  assert.match(obs.scope, /installed registry/)
  for (const args of Object.values(obs.captureArgs)) {
    assert.deepEqual(args, ['check', '--version', '26.1', '--format', 'json', '--installed', 'BOT_DIR', '--run-installed'])
  }
})

test('a task from a mixed review credits only its own evidence', async t => {
  const { review, save } = workspace(t)
  const cases = [
    { name: 'Synthetic', candidate: checkout, version: '1.21.4' },
    { name: 'Saved', base: pinned, candidate: control }
  ]
  const r = await review('--matrix', save('cases.json', { cases }))
  assert.match(r.creditMarkdown, /^Verified by .*synthetic checks and saved vanilla results$/)
  assert.match(r.tasks.find(t => t.mode === 'check').creditMarkdown, / · synthetic comparison$/)
  assert.match(r.tasks.find(t => t.mode === 'live').creditMarkdown, / · saved vanilla results$/)
})

test('an interrupted case cannot hide completed comparisons or be counted as clean', async t => {
  const { review, save } = workspace(t)
  const interrupted = json(control)
  interrupted.rows[0].checks.splice(-1, 1, { name: 'Live session', status: 'error', detail: 'Timed out before the final check' })
  save('interrupted.json', reportFor(interrupted))
  const bad = { name: 'Interrupted', candidate: 'interrupted.json' }
  const other = { name: 'Diagnostic control', base: pinned, candidate: control }
  const r = await review('--matrix', save('cases.json', { cases: [bad, other] }))
  assert.equal(r.exitCode, 2)
  assert.equal(r.verdict, 'incomplete')
  assert.equal(r.counts.regression, 2)
  assert.equal(r.counts.incomplete, 1)
  const error = r.tasks.find(task => task.kind === 'incomplete')
  assert.match(error.creditMarkdown, /^Report generated by .*incomplete review$/)
  assert.equal(r.creditMarkdown, error.creditMarkdown)
  assert.equal(error.observations[0].version, '26.4')
  assert.match(error.observations[0].candidate.detail, /--candidate .*Missing required checks.*Timed out/)
  for (const cases of [[], [bad, bad], [{ ...bad, unexpected: 1 }], [{ ...bad, version: 'unsupported' }], [{ ...bad, revisions: { shared: ['main'] } }]]) {
    const invalid = await review('--matrix', save('cases.json', { cases }))
    assert.equal(invalid.exitCode, 2)
    assert.equal(invalid.tasks[0].kind, 'incomplete')
  }
})

test('observations stay inert in the offline report and on a Markdown table row', async t => {
  const { review, save, out } = workspace(t)
  const raw = json(control)
  const marker = '</script><b>Example</b> | note'
  raw.rows[0].checks.find(c => c.status === 'fail').detail = marker
  const r = await review('--candidate', save('example.json', raw))
  assert.equal(r.tasks[0].observations[0].candidate.detail, marker)
  for (const file of ['index.html', 'summary.md']) assert(!readFileSync(join(out, file), 'utf8').includes(marker))
})

test('an unexercised nested protocol version stays visible even with identical measured inputs', async t => {
  const { review, out } = workspace(t)
  const candidate = mkdtempSync(join(__dirname, 'nested-'))
  t.after(() => rmSync(candidate, { recursive: true, force: true }))
  mkdirSync(join(candidate, 'lib/plugins'), { recursive: true })
  for (const file of ['package.json', 'lib/version.js', 'lib/plugins/entities.js']) {
    copyFileSync(join(checkout, file), join(candidate, file))
  }
  const protocol = join(candidate, 'node_modules/minecraft-protocol')
  mkdirSync(protocol, { recursive: true })
  writeFileSync(join(protocol, 'package.json'), JSON.stringify({ name: 'minecraft-protocol', version: '0.0.0-nested' }))
  const r = await review('--base', checkout, '--candidate', candidate, '--version', '26.1')
  const [row] = r.results
  assert.equal(r.verdict, 'existing_failures')
  assert.deepEqual(row.base.sources, row.candidate.sources)
  assert.deepEqual(row.installedPackages.filter(p => p.changed).map(p => p.name), ['minecraft-protocol'])
  assert.deepEqual(r.coverage[0].installedPackages, row.installedPackages)
  for (const file of ['summary.md', 'index.html']) {
    const output = readFileSync(join(out, file), 'utf8')
    assert.match(output, /0\.0\.0-nested/)
    assert.match(output, /version only/)
  }
})

test('a change to an unreviewed version is visible even when all reviewed checks agree', async t => {
  const { review } = workspace(t)
  // Resolve the same real dependencies as this package, with a different declaration.
  const candidate = mkdtempSync(join(__dirname, 'release-'))
  t.after(() => rmSync(candidate, { recursive: true, force: true }))
  mkdirSync(join(candidate, 'lib/plugins'), { recursive: true })
  for (const name of ['package.json', 'lib/plugins/entities.js']) copyFileSync(join(checkout, name), join(candidate, name))
  const declarations = readFileSync(join(checkout, 'lib/version.js'), 'utf8')
  writeFileSync(join(candidate, 'lib/version.js'), declarations.replace('[', "['99.99', "))
  for (const [base, after] of [[checkout, candidate], [candidate, checkout]]) {
    const r = await review('--base', base, '--candidate', after)
    assert.equal(r.exitCode, 2)
    assert.equal(r.tasks[0].check, 'Version coverage')
    assert.equal(r.tasks[0].observations[0].version, '99.99')
  }
  const focused = await review('--base', checkout, '--candidate', candidate, '--version', '1.21.8')
  assert.equal(focused.exitCode, 0)
  assert.equal(focused.results.length, 1)
})

test('an unrelated output page survives an accidental directory collision', async t => {
  const { out } = workspace(t)
  mkdirSync(out)
  const page = join(out, 'index.html')
  writeFileSync(page, 'Existing page')
  let error
  const status = await main(['review', '--candidate', pinned, '--out', out], undefined, {
    log: assert.fail,
    error: line => { error = line }
  })
  assert.equal(status, 2)
  assert.match(error, /unrelated files/)
  assert.equal(readFileSync(page, 'utf8'), 'Existing page')
})

test('a missing data input creates one restoration task in either direction', async t => {
  const { review, save, out } = workspace(t)
  const opts = { command: 'check', version: '1.21.4', mineflayer: checkout }
  const data = join(dirname(require.resolve('minecraft-data/package.json')), 'minecraft-data')
  const present = save('present.json', await run({ ...opts, minecraftData: data }))
  const absent = save('missing.json', await run({ ...opts, minecraftData: join(out, 'absent') }))
  for (const [base, candidate] of [[present, absent], [absent, present]]) {
    const r = await review('--base', base, '--candidate', candidate)
    assert.equal(r.exitCode, 2)
    assert.equal(r.tasks.length, 1)
    const [observation] = r.tasks[0].observations
    assert(observation.blocked.includes('Off hand'))
    assert.equal(r.counts.incomplete, observation.blocked.length + 1)
    assert.match(readFileSync(join(out, 'summary.md'), 'utf8'), /Cannot read minecraft-data/)
  }
})
