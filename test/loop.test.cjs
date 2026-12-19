'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { appendFileSync, mkdtempSync, readFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { judge } = require('../lib/loop.cjs')

const cli = require.resolve('../bin/mineflayer-compat.cjs')
const plan = require.resolve('../examples/loop/demo.json')
const worker = require.resolve('../examples/loop/example-worker.cjs')
const versions = require(plan).cases.map(c => c.version)

test('verification requires every assigned observation and rejects regressions elsewhere', () => {
  const observations = versions.map(version => ({ version, case: version + ' swing' }))
  const task = { check: 'Off hand', mode: 'check', observations }
  const results = observations.map(o => ({
    ...o,
    mode: task.mode,
    checks: [{ name: task.check, base: { status: 'fail' }, change: 'fixed' }]
  }))
  const status = exitCode => judge({ exitCode, results }, [task])[0]
  assert.equal(status(0), 'verified')
  assert.equal(status(1), 'rejected')
  assert.equal(status(2), 'incomplete')
  results.at(-1).checks[0].change = 'existing'
  assert.equal(status(0), 'rejected')
  results.pop()
  assert.equal(status(0), 'incomplete')
})

function demo (t) {
  const dir = mkdtempSync(join(tmpdir(), 'compat loop '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const out = join(dir, 'run')
  function run (command, expected, ...args) {
    const argv = [cli, command, '--plan', plan, '--out', out, ...args]
    const child = spawnSync(process.execPath, argv, { encoding: 'utf8', windowsHide: true })
    assert.equal(child.status, expected, child.stderr || child.stdout)
    const report = JSON.parse(readFileSync(join(out, 'verification.json'), 'utf8'))
    assert.equal(report.exitCode, child.status)
    return report
  }
  return { out, run }
}

test('the demo worker fixes one grouped failure across the full plan without editing the installation', t => {
  const { run } = demo(t)
  const installed = require.resolve('mineflayer/lib/plugins/entities.js')
  const original = readFileSync(installed)
  const { status, initial, proposals } = run('loop', 0, '--worker', worker)
  assert.equal(status, 'verified')
  assert.equal(initial.tasks.length, 1)
  assert.deepEqual(initial.tasks[0].observations.map(o => o.version), versions)
  assert.equal(proposals.length, 1)
  const [change] = proposals
  assert.equal(change.status, 'verified')
  assert.deepEqual(change.files, ['bot/lib/plugins/entities.js'])
  assert.match(change.patch, /^diff --git /)
  assert.deepEqual(change.review.results.map(r => r.version), versions)
  for (const row of change.review.results) {
    assert.equal(row.checks.find(c => c.name === 'Off hand').change, 'fixed')
    assert(row.checks.every(c => c.candidate.status === 'pass'))
  }
  assert.deepEqual(readFileSync(installed), original)
})

test('verify rejects an ineffective edit and stops if the saved evidence changes', t => {
  const { out, run } = demo(t)
  const pending = run('loop', 1)
  assert.equal(pending.status, 'awaiting_changes')
  appendFileSync(join(out, 'jobs', pending.proposals[0].id, 'work/bot/lib/plugins/entities.js'), '\n')
  const rejected = run('verify', 1)
  assert.equal(rejected.status, 'rejected')
  assert.equal(rejected.proposals[0].review.exitCode, 0)
  assert.equal(rejected.proposals[0].review.counts.existing, versions.length)

  appendFileSync(join(out, 'before/0.json'), '\n')
  const stale = run('verify', 2)
  assert.equal(stale.status, 'incomplete')
  assert.deepEqual(stale.proposals, [])
})
