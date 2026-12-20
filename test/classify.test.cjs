'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtemp, readFile, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { main } = require('../lib/cli.cjs')
const { classify, classifySnapshot, references } = require('../lib/classify.cjs')
const evidence = require('../examples/prs-26.4.json')

const plan = (prs, focus) => classifySnapshot({ schemaVersion: 1, prs }, '26.4', focus)
const row = (output, id) => output.decisions.find(p => p.id === id)
const find = (prs, repo, number) => prs.find(p => p.repo === repo && p.number === number)

test('normalize anchors and duplicate links before any request', () => {
  const pr = 'https://github.com/PrismarineJS/mineflayer/pull/4263'
  assert.deepEqual(references([pr, pr.toLowerCase() + '/files#diff-123', pr + '?q=x']), [{ repo: 'mineflayer', number: 4263 }])
  for (const invalid of [pr.replace('PrismarineJS', 'someone'), pr.replace('pull', 'issues'), pr + '/not-a-tab', '4263']) {
    assert.throws(() => references([pr, invalid]))
  }
})

test('a partial link list reports missing bot pins and separates failed lookups from compatibility', async () => {
  const link = 'https://github.com/PrismarineJS/mineflayer/pull/4263'
  const calls = []
  const bot = find(evidence.prs, 'mineflayer', 4263)
  const result = await classify({ version: '26.4', pr: [link, link + '#anchor', link.replace('mineflayer', 'prismarine-viewer')] }, async url => {
    calls.push(url)
    if (url.includes('prismarine-viewer')) throw Error('Unavailable')
    if (url.endsWith('/package.json')) {
      return JSON.stringify({ dependencies: { 'minecraft-data': 'github:Fork/node-minecraft-data#' + bot.pins['node-minecraft-data'] } })
    }
    return JSON.stringify({ ...bot, base: { sha: bot.base }, head: { sha: bot.head }, merged: false })
  })
  assert.equal(calls.length, 3)
  assert.equal(result.exitCode, 2)
  assert.equal(result.checks.length, 0)
  assert.equal(result.unlistedPins[0].pin, bot.pins['node-minecraft-data'])
  assert.equal(row(result, 'prismarine-viewer#4263').decision, 'blocked')
})

test('real version stack selects the exact loader gitlink and only varies data for the control', () => {
  const result = plan(evidence.prs, 'inventory')
  assert.deepEqual(plan([...evidence.prs.toReversed(), ...evidence.prs], 'inventory'), result)
  assert.equal(result.decisions.length, evidence.prs.length)
  assert.equal(result.exitCode, 0)
  assert.deepEqual(result.checks.map(c => c.data), ['minecraft-data#1359', 'minecraft-data#1358'])
  const [intended, control] = result.checks
  assert.deepEqual(intended.args.map(a => a === intended.revision ? control.revision : a), control.args)
  assert.equal(intended.revision, find(evidence.prs, 'node-minecraft-data', 476).pins['minecraft-data'])
  assert.equal(row(result, 'node-minecraft-protocol#1561').binding.match, 'same-tree')
  assert.equal(row(result, 'mineflayer#4261').decision, 'parent')
  assert.equal(row(result, 'minecraft-data-generator#101').decision, 'separate')
  assert.equal(row(result, 'prismarine-viewer#526').decision, 'excluded')
  assert.equal(row(result, 'prismarine-physics#174').decision, 'excluded')
  assert.ok(plan(evidence.prs, 'movement').followUp[0].companions.includes('prismarine-physics#174'))
})

test('a release range stays visible without displacing the exact loader pin', () => {
  const source = find(evidence.prs, 'minecraft-data', 1359)
  const range = { ...source, number: 1366, title: 'Import metadata for Minecraft 26.2+', head: 'b'.repeat(40) }
  const result = plan([...evidence.prs, range])
  assert.equal(row(result, 'minecraft-data#1366').decision, 'separate')
  assert.deepEqual(result.checks, plan(evidence.prs).checks)
  range.title = 'Import metadata for Minecraft 26.10+'
  assert.equal(row(plan([...evidence.prs, range]), 'minecraft-data#1366').decision, 'excluded')
})

test('pinning the parent does not select its child, even in the presence of another tip', () => {
  const prs = structuredClone(evidence.prs)
  const parent = find(prs, 'minecraft-data', 1358)
  find(prs, 'node-minecraft-data', 476).pins['minecraft-data'] = parent.head
  find(prs, 'mineflayer', 4263).pins['node-minecraft-protocol'] = find(prs, 'node-minecraft-protocol', 1560).head
  const result = plan(prs, 'swing')
  assert.deepEqual(result.checks.map(c => c.data), ['minecraft-data#1358'])
  assert.equal(row(result, 'minecraft-data#1359').decision, 'alternative')
  assert.deepEqual(result.followUp[0].companions, ['node-minecraft-protocol#1560'])
})

test('missing or ambiguous core evidence withholds executable choices', () => {
  const prs = structuredClone(evidence.prs)
  const loader = find(prs, 'node-minecraft-data', 476)
  const second = { ...loader, number: 477, head: 'b'.repeat(40) }
  assert.equal(plan([...prs, second]).exitCode, 2)
  assert.throws(() => plan([...prs, { ...second, number: 476 }]), /Conflicting/)
  const data = find(prs, 'minecraft-data', 1359)
  data.base = data.head
  assert.deepEqual(plan(prs).checks, [])
  data.base = find(prs, 'mineflayer', 4263).head
  assert.equal(plan(prs).checks.length, 1)
  loader.pins['minecraft-data'] = data.head.slice(0, -1) + 'a'
  assert.deepEqual(plan(prs).checks, [])
  delete loader.pins['minecraft-data']
  assert.equal(plan(prs).exitCode, 2)
})

test('matching mixed-edition titles require an explicit Java version', () => {
  const prs = structuredClone(evidence.prs)
  const bot = find(prs, 'mineflayer', 4263)
  bot.title = 'Java and Bedrock 26.4'
  assert.equal(row(plan(prs), 'mineflayer#4263').decision, 'unresolved')
  assert.equal(plan(prs).checks.length, 0)
  bot.title = 'Support Java 26.4 and Bedrock 1.26.40'
  assert.equal(row(plan(prs), 'mineflayer#4263').decision, 'selected')
})

test('release filtering keeps prereleases, Bedrock and longer versions out of a stable Java plan', () => {
  const prs = structuredClone(evidence.prs)
  const loader = find(prs, 'node-minecraft-data', 476)
  for (const title of ['26.40', '26.4.1', '26.4-rc1', '26.4 Release Candidate 1', '26.4 Pre-Release 1', 'Bedrock 26.4']) {
    loader.title = title
    assert.equal(plan(prs).exitCode, 2, title)
  }
})

test('offline CLI snapshot can be replayed exactly and output cannot overwrite a prior run', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'classify-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const out = join(dir, 'report')
  const invoke = async (file, ...args) => {
    let text
    const code = await main(['classify', '--version', '26.4', '--snapshot', file, '--format', 'json', ...args],
      undefined, { log: line => { text = line }, error: () => {} })
    return { code, text }
  }
  const file = require.resolve('../examples/prs-26.4.json')
  const first = await invoke(file, '--out', out)
  assert.equal(first.code, 0)
  assert.deepEqual(await invoke(join(out, 'snapshot.json')), first)
  assert.equal((await invoke(file, '--out', out)).code, 2)
  assert.equal(await readFile(join(out, 'plan.json'), 'utf8'), first.text + '\n')
})


test('snapshot optional metadata survives serialization and duplicate normalization', async () => {
  const out = join(await mkdtemp(join(tmpdir(), 'compat-metadata-')), 'output')
  const source = { ...evidence.prs[0], baseRef: 'release/26.4', headRef: 'Feature/Case', mergeable: false, state: 'merged', mergeCommit: 'f'.repeat(40) }
  const root = require('node:path').dirname(out)
  const input = join(root, 'input.json')
  try {
    await require('node:fs/promises').writeFile(input, JSON.stringify({ schemaVersion: 1, prs: [source, source] }))
    await classify({ snapshot: input, out, version: '26.4' })
    const saved = JSON.parse(await readFile(join(out, 'snapshot.json'), 'utf8')).prs[0]
    for (const key of ['baseRef', 'headRef', 'mergeable', 'mergeCommit']) assert.equal(saved[key], source[key])
    for (const patch of [{ headRef: 'bad\nref' }, { baseRef: 3 }, { mergeable: 'false' }, { mergeCommit: 'bad' }, { state: 'open' }]) {
      assert.throws(() => plan([{ ...source, ...patch }]))
    }
    assert.throws(() => plan([source, { ...source, mergeable: null }]), /Conflicting snapshots/)
    assert.deepEqual(plan([{ ...source, mergeable: null }]), plan([{ ...source, mergeable: true }]))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
