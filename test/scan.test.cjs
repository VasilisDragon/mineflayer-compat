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
  assert.match(result.scope, /Stopped before testing/)
  assert.match(await readFile(join(out, 'release.md'), 'utf8'), /No synthetic results/)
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

test('the requested PR counts once even at the discovery boundaries', async t => {
  const dir = await folder(t)
  const target = 'https://github.com/PrismarineJS/prismarine-physics/pull/174'
  const pr = { repo: 'prismarine-physics', number: 174, title: 'Support Java 26.4' }
  const prs = Array.from({ length: 40 }, (_, i) => ({ repo: 'mineflayer', number: i + 1, title: '26.4' }))
  const reads = []
  const capture = (name, hits) => scan({ version: '26.4', target: target + '/files', out: join(dir, name) }, assert.fail, url => {
    if (url.includes('/search/issues?')) return searchPage(hits)
    reads.push(url)
    return JSON.stringify({ ...pr, state: 'open', head: { sha: 'a'.repeat(40) }, base: { sha: 'b'.repeat(40) } })
  })
  const over = await capture('over', prs)
  assert.equal(over.exitCode, 2)
  assert.match(over.problems[0], /limit of 40/)
  assert.ok(over.next.includes('Include ' + target + ' in that file'))
  assert.equal(reads.length, 0)
  const empty = await capture('empty', [])
  assert.equal(empty.search.matched, 0)
  assert.equal(empty.decisions, 1)
  assert.ok(reads.some(url => url.endsWith('/prismarine-physics/pulls/174')))
  const matched = await capture('matched', [pr])
  assert.equal(matched.decisions, 1)
  assert.equal(matched.search.matched, 1)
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
      if (url.includes('/git/trees/')) return JSON.stringify({ sha: url.split('/').at(-1), tree: [{ path: 'minecraft-data', mode: '160000', type: 'commit', sha: data.head }] })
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

test('an unfamiliar version job leaves title counts unknown throughout the scan reports', async t => {
  const dir = await folder(t)
  const snapshot = join(dir, 'inputs.json')
  const out = join(dir, 'out')
  const bot = require('../examples/prs-26.4.json').prs.find(p => p.number === 4263)
  await writeFile(snapshot, JSON.stringify({ schemaVersion: 1, prs: [bot] }))
  const read = async url => {
    if (url.endsWith('/.github/workflows/ci.yml')) return 'jobs: { other: {} }'
    assert.ok(url.endsWith('/compare/' + bot.base + '...' + bot.head))
    return JSON.stringify({
      base_commit: { sha: bot.base }, commits: [{ sha: bot.head }], total_commits: 1,
      files: [{ filename: 'test/gameplay.js', status: 'added' }]
    })
  }
  await scan({ version: '26.4', out, snapshot }, assert.fail, read)
  const json = async file => JSON.parse(await readFile(join(out, file), 'utf8'))
  for (const selection of [await json('selection.json'), (await json('scan.json')).selection, (await json('release.json')).evidence.staticSelection]) {
    assert.equal(selection.exitCode, 2)
    assert.equal(selection.status, 'unknown')
    assert.equal(selection.titleCount, null)
    assert.equal(selection.targetMatches, null)
    assert.equal(selection.gapCount, null)
  }
  assert.match(await readFile(join(out, 'summary.md'), 'utf8'), /Unrecognized CI version job.*counts unknown/)
})

test('requested bot and its descendant use the same inputs, separate from pin and data control', async t => {
  const dir = await folder(t)
  const snapshot = join(dir, 'inputs.json')
  const out = join(dir, 'out')
  // Exercise the saved graph with the locked npm stack as a local stand-in on both sides.
  const graph = structuredClone(require('../examples/prs-26.4.json'))
  for (const pr of graph.prs) pr.title = pr.title.replace('26.4', '26.1')
  const bot = graph.prs.find(p => p.repo === 'mineflayer' && p.number === 4263)
  bot.state = 'merged' // Explicit snapshots can still compare historical stacks.
  await writeFile(snapshot, JSON.stringify(graph))
  const parent = graph.prs.find(p => p.repo === 'mineflayer' && p.head === bot.base)
  const start = parent.base
  const pin = bot.pins['node-minecraft-data']
  const tree = '1'.repeat(40)
  const read = async url => {
    if (url.endsWith('/git/trees/' + pin)) return JSON.stringify({ sha: pin, tree: [{ mode: '040000', path: 'minecraft-data', type: 'tree', sha: tree }] })
    const head = url.split('...').at(-1)
    assert.ok([parent.head, bot.head].includes(head))
    assert.ok(url.endsWith('/compare/' + start + '...' + head))
    return JSON.stringify({ base_commit: { sha: start }, commits: [{ sha: head }], total_commits: 1, files: [] })
  }
  const mineflayer = dirname(require.resolve('mineflayer/package.json'))
  const nodeMinecraftData = dirname(require.resolve('minecraft-data'))
  const minecraftData = join(nodeMinecraftData, 'minecraft-data')
  const calls = []
  const capture = opts => {
    calls.push(opts)
    return run({ ...opts, mineflayer, nodeMinecraftData, minecraftData })
  }
  const target = 'https://github.com/PrismarineJS/mineflayer/pull/' + parent.number
  const result = await scan({ version: '26.1', out, snapshot, target }, capture, read)
  assert.equal(result.exitCode, 1)
  assert.equal(result.review.verdict, 'existing_failures')
  assert.deepEqual(result.runs.map(r => r.name), ['bot-pin', 'intended', 'parent-control'])
  assert.deepEqual(result.target.chain.map(p => p.head), [parent.head, bot.head])
  assert.equal(result.target.selection.head, parent.head)
  assert.equal(result.selection.head, bot.head)
  assert.equal(result.target.probe.mineflayer, parent.head)
  assert.deepEqual(calls[3], { ...calls[1], mineflayer: parent.head })
  assert.match(await readFile(join(out, 'summary.md'), 'utf8'), /Requested PR with proposed inputs.*requested.json/)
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
  assert.match(result.creditMarkdown, /synthetic PR checks and static CI selection$/)
  const release = JSON.parse(await readFile(join(out, 'release.json'), 'utf8'))
  assert.equal(release.scanExitCode, result.exitCode)
  assert.equal(release.target.probe.revision, result.runs[1].revision)
  assert.equal(release.metadata, 'not requested')
  assert.equal(release.evidence.staticSelection.head, bot.head)
  assert.deepEqual(release.evidence.synthetic.map(x => x.diagnostic), [false, false, true])
  assert.equal(release.dependencies.find(x => x.kind === 'submodule').pr, 'minecraft-data#1359')
  assert.match(await readFile(join(out, 'summary.md'), 'utf8'), /\(release.md\)/)
  assert.match(await readFile(join(out, 'release.md'), 'utf8'), /diagnostic only/)
  const { name, version, homepage } = require('../package.json')
  for (const file of ['scan.json', 'release.json', 'selection.json', 'plan/plan.json', 'bot-pin.json', 'intended.json', 'parent-control.json']) {
    const saved = JSON.parse(await readFile(join(out, file), 'utf8'))
    assert.equal(saved.toolName, name)
    assert.equal(saved.toolVersion, version)
    assert.equal(saved.toolUrl, version.includes('-dev.') ? homepage : homepage + '/tree/v' + version)
    const prefix = ['plan/plan.json', 'release.json'].includes(file) ? 'Report generated by ' : 'Verified by '
    assert.ok(saved.creditMarkdown.startsWith(prefix + '[' + name + ' v' + version + '](' + saved.toolUrl + ')'))
  }
  assert.ok(!JSON.stringify(JSON.parse(await readFile(join(out, 'scan.json'), 'utf8'))).includes(dir))
})

test('a requested companion reports ancestry without treating a protocol pin as a synthetic test', async t => {
  const dir = await folder(t)
  const snapshot = join(dir, 'protocol.json')
  const prs = require('../examples/prs-26.4.json').prs.filter(p => p.repo === 'node-minecraft-protocol')
  await writeFile(snapshot, JSON.stringify({ schemaVersion: 1, prs }))
  const target = 'https://github.com/PrismarineJS/node-minecraft-protocol/pull/' + prs[0].number
  const result = await scan({ version: '26.4', out: join(dir, 'out'), snapshot, target }, assert.fail, assert.fail)
  assert.deepEqual(result.target.chain.map(p => p.head), prs.map(p => p.head))
  assert.match(result.target.summary, /metadata only/)
  assert.match(result.creditMarkdown, /^Report generated by .*PR metadata only$/)
  assert.equal(result.target.run, undefined)
  const absent = await scan({ version: '26.4', out: join(dir, 'missing'), snapshot, target: target + '0' }, assert.fail, assert.fail)
  assert.equal(absent.exitCode, 2)
  assert.match(absent.target.summary, /Missing from the supplied scope/)
  await assert.rejects(scan({ version: '26.4', target: 'https://example.com/test' }), /PrismarineJS/)
  await assert.rejects(scan({ version: '26.4', snapshot, jobLogs: true, via: 'gh' }), /live scan/)
})

test('a scan with stale evidence rejects the entire attachment and preserves the partial report', async t => {
  const dir = await folder(t)
  const out = join(dir, 'out')
  const evidence = join(dir, 'earlier.json')
  const snapshot = join(dir, 'inputs.json')
  const pr = require('../examples/prs-26.4.json').prs.find(p => p.number === 193)
  await writeFile(snapshot, JSON.stringify({ schemaVersion: 1, prs: [pr] }))
  const observation = { kind: 'localTests', check: 'inventory', passed: 1, total: 1 }
  const row = sha => ({ ...observation, revisions: { 'prismarine-item#193': sha } })
  await writeFile(evidence, JSON.stringify({ schemaVersion: 1, version: '26.4', observations: [row(pr.head), row(pr.base)] }))
  const result = await scan({ version: '26.4', snapshot, out, evidence }, assert.fail, assert.fail)
  assert.equal(result.exitCode, 2)
  assert.match(result.problems.join(' '), /stale release evidence at observation 2/)
  const release = JSON.parse(await readFile(join(out, 'release.json'), 'utf8'))
  assert.deepEqual(release.evidence.supplied.localTests, [])
  assert.equal(release.prs[0].head, pr.head)
})
