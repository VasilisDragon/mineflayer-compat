'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { fetchReleaseSources, packageName } = require('../lib/release-sources.cjs')

const head = 'a'.repeat(40)
const other = 'b'.repeat(40)
const row = (repo, number, pins = {}) => ({ repo, number, head, base: other, state: 'open', draft: false, pins })
const run = (fields = {}) => ({
  head_sha: head,
  app: { slug: 'github-actions' },
  status: 'completed',
  conclusion: 'success',
  name: 'Node 24',
  html_url: 'https://github.com/PrismarineJS/mineflayer/actions/runs/42/job/83?tab=summary',
  ...fields
})
const results = (runs, total = runs.length) => JSON.stringify({ total_count: total, check_runs: runs })

test('reads commit-scoped Actions checks once and latest packages for listed repos and bot pins', async () => {
  const reads = []
  const report = await fetchReleaseSources([
    row('mineflayer', 1, { 'node-minecraft-data': other, 'prismarine-physics': other }),
    row('mineflayer', 2),
    row('minecraft-data', 3),
    row('minecraft-data-generator', 4),
    row('../unrelated', 5)
  ], {
    request: async url => {
      reads.push(url)
      return results(url.includes('/mineflayer/') ? [run(), run({ app: { slug: 'unrelated' }, conclusion: 'failure' })] : [])
    },
    npmRequest: async url => {
      reads.push(url)
      const name = new URL(url).pathname.split('/')[1]
      return JSON.stringify({ name, version: '1.2.3', gitHead: other })
    }
  })
  assert.deepEqual(reads.sort(), [
    ...['minecraft-data', 'minecraft-data-generator', 'mineflayer'].map(repo =>
      'https://api.github.com/repos/PrismarineJS/' + repo + '/commits/' + head + '/check-runs?filter=latest&per_page=100'),
    ...['minecraft-data', 'mineflayer', 'prismarine-physics'].map(name => 'https://registry.npmjs.org/' + name + '/latest')
  ].sort())
  assert.deepEqual(report.checks['mineflayer#1'], {
    head,
    state: 'success',
    jobs: [{ name: 'Node 24', conclusion: 'success', url: 'https://github.com/PrismarineJS/mineflayer/actions/runs/42/job/83' }],
    complete: true
  })
  assert.deepEqual(report.checks['mineflayer#2'], report.checks['mineflayer#1'])
  assert.deepEqual(report.checks['minecraft-data#3'], { head, state: 'unknown', jobs: [], complete: true })
  assert.deepEqual(report.packages['node-minecraft-data'], { name: 'minecraft-data', version: '1.2.3', gitHead: other })
  assert.equal(packageName('minecraft-data'), null)
  assert.deepEqual(report.problems, [])
})

test('keeps partial, wrong-head and unavailable metadata distinct from empty checks', async () => {
  const report = await fetchReleaseSources([
    row('mineflayer', 1),
    row('node-minecraft-data', 2),
    row('minecraft-data', 3)
  ], {
    request: async url => {
      if (url.includes('/mineflayer/')) return results([run({ html_url: 'https://unrelated.test/job' })], 102)
      if (url.includes('/node-minecraft-data/')) return results([run({ head_sha: other, conclusion: 'failure' })])
      throw Error('private request failure')
    },
    npmRequest: async url => url.includes('/mineflayer/')
      ? JSON.stringify({ name: 'mineflayer', version: '1.2.3', gitHead: 'main' })
      : JSON.stringify({ name: 'different-name', version: '1.2.3', gitHead: other })
  })
  assert.deepEqual(report.checks['mineflayer#1'], {
    head, state: 'unknown', complete: false, jobs: [{ name: 'Node 24', conclusion: 'success', url: null }]
  })
  for (const id of ['node-minecraft-data#2', 'minecraft-data#3']) {
    assert.deepEqual(report.checks[id], { head, state: 'unknown', complete: false, jobs: [] })
  }
  assert.deepEqual(report.packages, { mineflayer: { name: 'mineflayer', version: '1.2.3', gitHead: null } })
  assert.equal(report.problems.length, 4)
  assert.ok(report.problems.every(problem => !problem.includes('private request failure')))
})

test('aggregates completed and pending check conclusions with a shared concurrency limit', async () => {
  const repos = ['mineflayer', 'node-minecraft-data', 'minecraft-data', 'minecraft-data-generator', 'node-minecraft-protocol']
  let active = 0
  let peak = 0
  async function reply (data) {
    peak = Math.max(peak, ++active)
    await new Promise(resolve => setImmediate(resolve))
    active--
    return data
  }
  const report = await fetchReleaseSources(repos.map(repo => row(repo, 1)), {
    request: url => reply(results(url.includes('/mineflayer/')
      ? [run({ conclusion: 'failure' }), run({ status: 'queued', conclusion: null, html_url: null })]
      : [run({ status: 'in_progress', conclusion: null })])),
    npmRequest: url => reply(JSON.stringify({ name: new URL(url).pathname.split('/')[1], version: '1.2.3' }))
  })
  assert.equal(report.checks['mineflayer#1'].state, 'failure')
  assert.equal(report.checks['node-minecraft-data#1'].state, 'pending')
  assert.deepEqual(report.problems, [])
  assert.equal(peak, 4)
})

test('log reads are opt-in, bounded, unique per listed job and restricted to head-matched Actions failures', async () => {
  const failed = n => run({ conclusion: 'failure', html_url: 'https://github.com/PrismarineJS/mineflayer/actions/runs/12/job/' + n })
  const runs = [run(), failed(1), failed(1), { ...failed(2), head_sha: other }, { ...failed(3), html_url: 'https://other.test/job/3' },
    ...Array.from({ length: 40 }, (_, i) => failed(4 + i))]
  const reads = []
  const fetchJobs = async jobLogs => {
    const report = await fetchReleaseSources([row('mineflayer', 1), row('mineflayer', 2)], {
      jobLogs,
      request: async url => {
        if (url.includes('/check-runs?')) return results(runs)
        reads.push(url)
        throw Error('private details')
      },
      npmRequest: async () => JSON.stringify({ name: 'mineflayer', version: '1.0.0' })
    })
    assert.doesNotMatch(JSON.stringify(report), /private details/)
    return report.checks['mineflayer#1']
  }
  await fetchJobs()
  assert.deepEqual(reads, [])
  const checks = await fetchJobs(true)
  assert.equal(checks.complete, false)
  assert.deepEqual(reads, [1, ...Array.from({ length: 39 }, (_, i) => i + 4)].map(n =>
    'https://api.github.com/repos/PrismarineJS/mineflayer/actions/jobs/' + n + '/logs'))
  assert.equal(checks.jobs[1].log.status, 'unavailable')
  assert.equal(checks.jobs[2].log.status, 'missing-link')
  assert.equal(checks.jobs.at(-1).log.status, 'limit')
})
