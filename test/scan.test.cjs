'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtemp, writeFile, readFile, rm } = require('node:fs/promises')
const { join, dirname } = require('node:path')
const { tmpdir } = require('node:os')
const { scan } = require('../lib/scan.cjs')
const { run } = require('../lib/runner.cjs')

async function folder (t) {
  const dir = await mkdtemp(join(tmpdir(), 'compat scan '))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

function searchPage (prs) {
  const items = prs.map(({ repo, number, title }) => ({
    number,
    title,
    body: null,
    state: 'open',
    pull_request: {},
    html_url: `https://github.com/PrismarineJS/${repo}/pull/${number}`
  }))
  return JSON.stringify({ items, total_count: items.length, incomplete_results: false })
}

test('a failed search saves an incomplete handoff, never runs examples or overwrites a prior report', async t => {
  const out = join(await folder(t), 'review')
  const opts = { version: '26.4', out }
  const offline = async () => { throw Error('offline') }
  const result = await scan(opts, assert.fail, offline)
  assert.equal(result.exitCode, 2)
  assert.deepEqual(result.runs, [])
  assert.match(await readFile(join(out, 'summary.md'), 'utf8'), /search failed/)
  await assert.rejects(scan(opts, assert.fail, offline), { code: 'EEXIST' })
})

test('41 release matches stop before metadata reads and give a scoped retry in both reports', async t => {
  const out = join(await folder(t), 'out')
  const prs = Array.from({ length: 42 }, (_, i) => ({ repo: 'mineflayer', number: i + 1, title: i ? '26.4' : '26.40' }))
  let requests = 0
  await scan({ version: '26.4', out }, assert.fail, () => {
    requests++
    return searchPage(prs)
  })
  assert.equal(requests, 1)
  const report = JSON.parse(await readFile(join(out, 'scan.json'), 'utf8'))
  assert.equal(report.exitCode, 2)
  assert.equal(report.search.scanned, 42)
  assert.equal(report.search.matched, 41)
  assert.equal(report.search.limit, 40)
  assert.match(report.next, /bot.*loader.*matching minecraft-data.*--links prs.txt/)
  const summary = await readFile(join(out, 'summary.md'), 'utf8')
  assert.match(summary, /41 PRs matched.*limit of 40/)
  assert.ok(summary.includes(report.next))
})

test('stale open hits cannot supply a selected bot or an executable plan', async t => {
  const dir = await folder(t)
  const prs = require('../examples/prs-26.4.json').prs.filter(p => [4263, 476, 1359].includes(p.number))
  const data = prs.find(p => p.repo === 'minecraft-data')
  for (const state of ['closed', 'merged']) {
    const out = join(dir, state)
    let probes = 0
    const result = await scan({ version: '26.4', out }, () => { probes++ }, url => {
      if (url.includes('/search/issues?')) return searchPage(prs)
      if (url.endsWith('/package.json')) return JSON.stringify({ dependencies: {} })
      if (url.includes('/git/trees/')) return JSON.stringify({ tree: [{ path: 'minecraft-data', mode: '160000', type: 'commit', sha: data.head }] })
      const pr = prs.find(p => url.endsWith(`/${p.repo}/pulls/${p.number}`))
      const bot = pr.repo === 'mineflayer'
      return JSON.stringify({ ...pr, head: { sha: pr.head }, base: { sha: pr.base }, state: bot ? 'closed' : 'open', merged: bot && state === 'merged' })
    })
    assert.equal(result.exitCode, 2)
    assert.equal(probes, 0)
    assert.ok(!result.selected.some(p => p.id === 'mineflayer#4263'))
    assert.match(await readFile(join(out, 'summary.md'), 'utf8'), new RegExp('mineflayer#4263 is now ' + state))
    const plan = JSON.parse(await readFile(join(out, 'plan', 'plan.json'), 'utf8'))
    assert.deepEqual(plan.checks, [])
  }
})

test('ambiguous choices stop a scan before any synthetic probe', async t => {
  const dir = await folder(t)
  const snapshot = join(dir, 'snapshot.json')
  const input = structuredClone(require('../examples/prs-26.4.json'))
  const other = input.prs.find(p => p.repo === 'mineflayer' && p.number === 4263)
  input.prs.push({ ...other, number: 5000, head: '1'.repeat(40) })
  await writeFile(snapshot, JSON.stringify(input))
  const result = await scan({ version: '26.4', out: join(dir, 'out'), snapshot }, assert.fail, assert.fail)
  assert.equal(result.exitCode, 2)
  assert.match(result.problems.join(' '), /mineflayer stack tip/)
  assert.deepEqual(result.runs, [])
})

test('vendored baseline and proposed data use the same probes, with the parent outside the comparison', async t => {
  const dir = await folder(t)
  const snapshot = join(dir, 'inputs.json')
  const out = join(dir, 'out')
  // Exercise the saved graph with the locked npm stack as a local stand-in on both sides.
  const graph = structuredClone(require('../examples/prs-26.4.json'))
  for (const pr of graph.prs) pr.title = pr.title.replace('26.4', '26.1')
  const bot = graph.prs.find(p => p.repo === 'mineflayer' && p.number === 4263)
  bot.state = 'merged' // Explicit snapshots can still compare historical stacks.
  await writeFile(snapshot, JSON.stringify(graph))
  const start = graph.prs.find(p => p.repo === 'mineflayer' && p.head === bot.base).base
  const pin = bot.pins['node-minecraft-data']
  const tree = '1'.repeat(40)
  const read = async url => {
    if (url.endsWith('/git/trees/' + pin)) return JSON.stringify({ sha: pin, tree: [{ mode: '040000', path: 'minecraft-data', type: 'tree', sha: tree }] })
    assert.ok(url.endsWith('/compare/' + start + '...' + bot.head))
    return JSON.stringify({ base_commit: { sha: start }, commits: [{ sha: bot.head }], total_commits: 1, files: [] })
  }
  const mineflayer = dirname(require.resolve('mineflayer/package.json'))
  const nodeMinecraftData = dirname(require.resolve('minecraft-data'))
  const minecraftData = join(nodeMinecraftData, 'minecraft-data')
  const calls = []
  const capture = opts => {
    calls.push(opts)
    return run({ ...opts, mineflayer, nodeMinecraftData, minecraftData })
  }
  const result = await scan({ version: '26.1', out, snapshot }, capture, read)
  assert.equal(result.exitCode, 1)
  assert.equal(result.review.verdict, 'existing_failures')
  assert.deepEqual(result.runs.map(r => r.name), ['bot-pin', 'intended', 'parent-control'])
  assert.equal(calls[0].vendored, true)
  assert.equal(calls[0].minecraftData, tree)
  assert.equal(calls[0].nodeMinecraftData, pin)
  assert.equal(calls[1].nodeMinecraftData, calls[2].nodeMinecraftData)
  assert.notEqual(calls[1].minecraftData, calls[2].minecraftData)
  assert.equal(result.runs[0].fingerprint.length, 64)
  assert.equal(result.runs[0].fingerprint, result.runs[1].fingerprint)
  const report = JSON.parse(await readFile(join(out, 'review', 'review.json'), 'utf8'))
  assert.deepEqual(report.results[0].base.sources, JSON.parse(await readFile(join(out, 'bot-pin.json'), 'utf8')).sources)
  assert.ok(report.results[0].base.sources['Data 1'].endsWith('/minecraft-data'))
  assert.equal(result.selection.exitCode, 0)
  const { name, version, homepage } = require('../package.json')
  for (const file of ['scan.json', 'selection.json', 'plan/plan.json', 'bot-pin.json', 'intended.json', 'parent-control.json']) {
    const saved = JSON.parse(await readFile(join(out, file), 'utf8'))
    assert.equal(saved.toolName, name)
    assert.equal(saved.toolVersion, version)
    assert.equal(saved.toolUrl, homepage + '/tree/v' + version)
  }
  assert.ok(!JSON.stringify(JSON.parse(await readFile(join(out, 'scan.json'), 'utf8'))).includes(dir))
})
