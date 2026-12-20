'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtemp, writeFile, rm } = require('node:fs/promises')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { classifySnapshot } = require('../lib/classify.cjs')
const { readEvidence, releaseReport, renderRelease, packageLines } = require('../lib/release.cjs')
const { fetchReleaseSources } = require('../lib/release-sources.cjs')

const snapshot = require('../examples/prs-26.4.json')
const scan = { version: '26.4', exitCode: 0, started: '2026-12-19', source: 'supplied links', runs: [], problems: [] }
const job = 'https://github.com/PrismarineJS/mineflayer/actions/runs/12/job/34'

test('a partial Actions page keeps the observed failure and flags the missing jobs', async () => {
  const bot = snapshot.prs.find(p => p.repo === 'mineflayer' && p.number === 4263)
  const prs = [{ ...bot, state: 'open' }]
  const plan = classifySnapshot({ schemaVersion: 1, prs }, scan.version)
  const key = 'mineflayer#4263'
  const sources = await fetchReleaseSources(prs, {
    request: async () => JSON.stringify({
      total_count: 101,
      check_runs: [{ head_sha: bot.head, app: { slug: 'github-actions' }, name: 'CI', status: 'completed', conclusion: 'failure', html_url: job }]
    }),
    npmRequest: async () => '{}'
  })
  const r = releaseReport(scan, prs, plan, sources)
  assert.deepEqual(r.review.failed, [key])
  assert.deepEqual(r.review.unknown, [key])
  assert.deepEqual(r.review.failedWithoutLog, [key])
  assert.equal(r.review.jobFailures[0].failed, 1)
})

test('a published loader can contain a merged data change without selecting that PR or pinning its head', async () => {
  const data = { ...snapshot.prs.find(p => p.number === 1359), state: 'merged', mergeCommit: 'a'.repeat(40) }
  const loader = { ...snapshot.prs.find(p => p.number === 476), state: 'merged', title: 'Release 3.2.1', mergeCommit: 'b'.repeat(40) }
  const prs = [loader, data]
  const plan = classifySnapshot({ schemaVersion: 1, prs }, scan.version)
  assert.deepEqual(plan.checks, [])
  const pin = 'c'.repeat(40)
  const head = loader.mergeCommit
  const compare = { base_commit: { sha: data.mergeCommit }, merge_base_commit: { sha: data.mergeCommit },
    ahead_by: 2, behind_by: 0, status: 'ahead' }
  let publication = head
  async function read () {
    const sources = await fetchReleaseSources(prs, {
      plan,
      npmRequest: async url => JSON.stringify(url.endsWith('/latest')
        ? { name: 'minecraft-data', version: '3.3.0', gitHead: 'f'.repeat(40) }
        : { name: 'minecraft-data', version: '3.2.1', gitHead: publication }),
      request: async url => {
        if (url.endsWith('/git/trees/' + head)) return JSON.stringify({ sha: head, tree: [
          { type: 'commit', mode: '160000', path: 'minecraft-data', sha: pin }
        ] })
        if (url.includes('/minecraft-data/compare/' + data.mergeCommit + '...' + pin)) return JSON.stringify(compare)
        return JSON.stringify({ total_count: 0, check_runs: [] })
      }
    })
    return releaseReport({ ...scan, exitCode: 2 }, prs, plan, sources)
  }
  const report = await read()
  assert.equal(report.prs[0].decision, 'separate')
  assert.equal(report.prs[0].javaVersion, null)
  assert.equal(report.prs[0].npm.match, 'different')
  assert.equal(report.prs[0].packageRelease.match, 'merge-commit')
  assert.equal(report.prs[0].packageRelease.dataPin, pin)
  assert.equal(report.dependencies[0].pin, loader.pins['minecraft-data'])
  assert.notEqual(report.dependencies[0].pin, pin)
  assert.equal(report.history[0].includesMerge, true)
  assert.equal(report.history[0].tip, pin)
  const line = r => renderRelease(r).split('\n').find(s => s.startsWith('- minecraft-data@3.2.1'))
  assert.match(line(report), /npm gitHead bbbbbbbb matches the merge of node-minecraft-data#476 · published data pin cccccccc · data history includes merge of minecraft-data#1359/)
  assert.equal(report.scanExitCode, 2)

  compare.merge_base_commit.sha = 'd'.repeat(40)
  const unknown = await read()
  assert.equal(unknown.history[0].includesMerge, null)
  assert.match(line(unknown), /ancestry unknown for merge of minecraft-data#1359/)
  Object.assign(compare, { status: 'diverged', behind_by: 1 })
  const diverged = await read()
  assert.equal(diverged.history[0].includesMerge, false)
  assert.match(line(diverged), /does not descend from merge of minecraft-data#1359/)
  publication = 'e'.repeat(40)
  const other = await read()
  assert.equal(other.prs[0].packageRelease.match, 'different')
  assert.deepEqual(other.history, [])
  assert.match(line(other), /matches no known revision of node-minecraft-data#476 · published data pin unknown · merge ancestry unknown/)
})

test('a package summary only attributes ancestry to the release that was compared', () => {
  const pkg = { name: 'mineflayer', gitHead: 'e'.repeat(40), match: 'exact' }
  const [older, newer] = packageLines([
    { ...pkg, id: 'mineflayer#2', version: '1.0.0' },
    { ...pkg, id: 'mineflayer#3', version: '1.0.1', gitHead: 'f'.repeat(40) }
  ], [{ from: 'mineflayer#3', repo: 'mineflayer', change: 'mineflayer#1', includesMerge: true }])
  assert.match(older, /matches the head of mineflayer#2 · merge ancestry unknown/)
  assert.doesNotMatch(older, /mineflayer#1/)
  assert.match(newer, /1\.0\.1 .*matches the head of mineflayer#3 · source history includes merge of mineflayer#1/)
})

test('the branch target, pinned commit, matching tree and npm publication are independent', () => {
  const graph = structuredClone(snapshot)
  const loader = graph.prs.find(x => x.number === 476)
  const bot = graph.prs.find(x => x.number === 4263)
  Object.assign(loader, { baseRef: 'master', mergeable: false })
  Object.assign(bot, { state: 'merged', mergeCommit: 'd'.repeat(40) })
  graph.prs.push({ ...loader, number: 500, title: 'Add Java 26.4.1', head: 'a'.repeat(40) })
  const sources = {
    checks: {
      'node-minecraft-data#476': { head: loader.head, state: 'success', complete: true, jobs: [] },
      'mineflayer#4263': { head: bot.base, state: 'failure', complete: true, jobs: [] }
    },
    packages: {
      'node-minecraft-data': { version: '1.0.0', gitHead: loader.head },
      mineflayer: { version: '2.0.0', gitHead: bot.mergeCommit }
    }
  }
  const r = releaseReport(scan, graph.prs, classifySnapshot(graph, scan.version), sources)
  const row = n => r.prs.find(p => p.id.endsWith('#' + n))
  const pin = repo => r.dependencies.find(p => p.repo === repo)
  assert.equal(row(476).baseRef, 'master')
  assert.equal(row(476).parent, null)
  assert.equal(row(476).npm.match, 'exact')
  assert.equal(row(476).hostedCI.state, 'success')
  assert.deepEqual(r.review.conflicts, ['node-minecraft-data#476'])
  assert.equal(row(4263).hostedCI.state, 'unknown')
  assert.equal(row(4263).npm.match, 'merge-commit')
  assert.equal(row(1359).parent, 'minecraft-data#1358')
  assert.equal(row(1359).javaVersion, '26.4')
  assert.equal(row(1359).npm, null)
  assert.equal(row(500).javaVersion, null)
  assert.equal(row(500).decision, 'excluded')
  assert.equal(pin('minecraft-data').pr, 'minecraft-data#1359')
  assert.equal(pin('node-minecraft-data').pr, null)
  assert.equal(pin('node-minecraft-data').npm.match, 'different')
  assert.equal(pin('node-minecraft-protocol').match, 'same-tree')
  assert.equal(pin('node-minecraft-protocol').npm.match, 'unknown')
  assert.match(renderRelease(r), /title only · 26\.4\.1/)
})

test('job evidence is scoped to one revision and link, and local passes never clear Actions failures', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'compat-evidence-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'results.json')
  const { head } = snapshot.prs.find(p => p.number === 4263)
  const key = 'mineflayer#4263'
  const result = { kind: 'localTests', check: 'slot | move', passed: 2, total: 2, revisions: { [key]: head } }
  const log = { ...result, kind: 'ciLog', job, passed: 0 }
  async function read (observations, version = scan.version) {
    await writeFile(file, JSON.stringify({ schemaVersion: 1, version, observations }))
    return readEvidence(file, scan.version, snapshot.prs)
  }
  await assert.rejects(read([result], '26.1'))
  for (const bad of [{ passed: 3 }, { total: 0 }, { revisions: {} }, { check: 'two\nlines' },
    { job: job.replace('mineflayer', 'minecraft-data') }, { job: job + '?x=1' }]) {
    await assert.rejects(read([{ ...log, ...bad }]), /observation 1/)
  }
  const checks = { [key]: { head, state: 'failure', complete: true, jobs: [{ url: job, conclusion: 'failure' }] } }
  const report = async link => releaseReport(scan, snapshot.prs, classifySnapshot(snapshot, scan.version), { checks },
    await read([result, { ...log, job: link }]))
  const r = await report(job)
  assert.equal(r.scanExitCode, 0)
  assert.equal(r.prs.find(x => x.id === key).hostedCI.cause, null)
  assert.equal(r.review.jobFailures[0].groups[0].source, 'supplied')
  assert.deepEqual(r.review.jobFailures[0].groups[0].jobs, [job])
  assert.deepEqual(r.review.failed, [key])
  assert.deepEqual(r.review.failedWithoutLog, [])
  checks[key].jobs[0].conclusion = 'timed_out'
  assert.deepEqual((await report(job)).review.failedWithoutLog, [])
  assert.deepEqual(r.evidence.supplied.liveGameplay, [])
  assert.ok(renderRelease(r).includes('slot \\| move'))
  const old = await report(job + '5')
  assert.equal(old.evidence.supplied.ciLog[0].listedAtHead, false)
  assert.deepEqual(old.review.failedWithoutLog, [key])
  assert.deepEqual(old.review.jobFailures[0].groups, [])
})

test('groups repeated hosted errors by exact message and test location, keeping unknown failures separate', async () => {
  const bot = snapshot.prs.find(p => p.number === 4263)
  const message = 'No chunk implementation for pc 26.4 found'
  const stack = text => '2026-12-08T17:47:32.4688422Z Exception during run: Error: ' + text +
    '\n at loader (/private/node_modules/lib.js:12:4)\n at Object.<anonymous> (/private/test/internalTest.js:16:44)\n'
  const logs = [
    stack(message) + stack(message),
    stack(message) + 'Exception during run: TypeError: private details\n at loader (/private/node_modules/lib.js:1:1)',
    stack(message).replace(':16:', ':17:'),
    stack('private text'),
    stack(message) + stack('another exception'),
    '##[error]Process completed with exit code 1.',
    'Error: Timeout of 5000ms exceeded. (/private/test/client.js)\n'.repeat(2),
    'Error: Timeout of 5000ms exceeded. (/private/test/client.js)'
  ]
  const runs = logs.map((_, i) => ({ head_sha: bot.head, app: { slug: 'github-actions' }, status: 'completed',
    conclusion: 'failure', name: 'MC ' + i, html_url: job + i }))
  const sources = await fetchReleaseSources([bot], {
    jobLogs: true,
    request: async url => url.includes('check-runs') ? JSON.stringify({ total_count: runs.length, check_runs: runs })
      : logs[Number(url.split('/').at(-2).slice(-1))],
    npmRequest: async url => JSON.stringify({ name: new URL(url).pathname.split('/')[1], version: '1.0.0' })
  })
  const target = { summary: 'requested PR' }
  const report = releaseReport({ ...scan, target }, [bot], null, sources)
  const [{ groups, failed, ungrouped }] = report.review.jobFailures
  assert.equal(failed, 8)
  assert.deepEqual(groups.map(g => g.jobs), [[job + 0, job + 1], [job + 2], [job + 3]])
  assert.deepEqual(groups[0].additionalExceptions, [job + 1])
  assert.deepEqual(ungrouped.map(j => j.status), ['ambiguous', 'unrecognized', 'timeouts', 'timeouts'])
  assert.deepEqual(ungrouped.slice(-2).map(j => j.timeouts[0].count), [2, 1])
  assert.equal(report.prs[0].hostedCI.jobs[0].log.errorLine, 4)
  assert.doesNotMatch(JSON.stringify(report), /private|another exception/)
  const text = renderRelease(report)
  assert.match(text, /Requested · requested PR/)
  assert.match(text, /2\/8 failed jobs .*No chunk implementation for pc 26.4 found at test\/internalTest.js:16:44/)
  assert.match(text, /2 timeout lines at 5000 ms in test\/client.js/)
  assert.ok(text.includes(job + 1))
  assert.match(text, /Additional exception in job 2/)
})
