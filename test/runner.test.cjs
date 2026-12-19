'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { dirname, join } = require('node:path')
const { spawnSync } = require('node:child_process')
const { readFiles, readData, source } = require('../lib/sources.cjs')
const { reviewedLoader, registryChecks } = require('../lib/registry.cjs')

const mf = dirname(require.resolve('mineflayer/package.json'))
const wrapper = dirname(require.resolve('minecraft-data'))
const mc = join(wrapper, 'minecraft-data')

function run (args) {
  const result = spawnSync(process.execPath, [require.resolve('../bin/mineflayer-compat.cjs'), ...args, '--format', 'json'], {
    encoding: 'utf8', windowsHide: true
  })
  assert.equal(result.stderr, '')
  const report = JSON.parse(result.stdout)
  assert.equal(result.status, report.exitCode)
  assert(!result.stdout.includes('node_modules'))
  return report
}

test('missing live inputs identify the flag without leaking a local path', () => {
  const report = run(['live', '--version', '26.1', '--mineflayer', mf,
    '--server-jar', join(mc, 'server.jar'), '--eula-file', join(mc, 'absent.txt')])
  assert.equal(report.exitCode, 2)
  assert.match(report.rows[0].checks[0].detail, /--eula-file/)
  assert.equal(report.suite, 'vanilla-v4')
})

test('a single demo limits the report to its own version', () => {
  for (const [version, name] of [['26.4', 'Main hand'], ['26.1', 'Off hand']]) {
    const report = run(['demo', '--version', version])
    assert.equal(report.exitCode, 1)
    const failed = report.rows.flatMap(r => r.checks).filter(c => c.status === 'fail')
    assert.deepEqual(failed.map(c => c.name), [name])
  }
})

test('the offline matrix distinguishes the four action mismatches from the mapped-hand mismatch', () => {
  const report = run(['demo', '--version', 'all'])
  assert.equal(report.exitCode, 1)
  assert.equal(report.counts.error, 0)
  const failures = report.rows.flatMap(row => row.checks.filter(c => c.status === 'fail')
    .map(c => [row.name.split(' ')[0], c.name]))
  assert.deepEqual(failures, [
    ['1.21.4', 'Off hand'], ['1.21.8', 'Off hand'], ['1.21.11', 'Off hand'],
    ['26.1', 'Off hand'], ['26.4', 'Main hand']
  ])
})

test('an installed checkout selects the same loader and raw data as explicit paths', () => {
  const direct = run(['check', '--version', '1.21.8', '--mineflayer', mf, '--node-minecraft-data', wrapper, '--minecraft-data', mc])
  const local = run(['check', '--version', '1.21.8', '--installed', mf])
  assert.match(local.mode, /pinned consumers/)
  assert.equal(local.exitCode, 1)
  assert.deepEqual(local.sources, direct.sources)
  assert.deepEqual(local.rows, direct.rows)
  const invalid = run(['check', '--version', '1.21.8', '--installed', wrapper])
  assert.equal(invalid.exitCode, 2)
  assert.match(invalid.rows[0].checks[0].detail, /Mineflayer checkout/)
})

test('a missing candidate marks the run incomplete but the other data still runs', () => {
  const report = run(['check', '--version', '26.1', '--mineflayer', mf, '--node-minecraft-data', wrapper,
    '--minecraft-data', join(mc, 'absent'), '--minecraft-data', mc])
  assert.equal(report.exitCode, 2)
  assert.equal(report.counts.error, 1)
  assert(report.rows[1].checks.some(c => c.name === 'prismarine-block' && c.status === 'pass'))
  assert(report.rows[1].checks.some(c => c.name === 'Off hand' && c.status === 'fail'))
})

test('data and loader checks use the selected files, then restore installed dependencies', async () => {
  const original = require('minecraft-data')
  const src = await source('node-minecraft-data', wrapper)
  const loader = await reviewedLoader(src)
  const data = await readData(await source('minecraft-data', mc), '26.1')
  const checks = registryChecks(loader('26.1', structuredClone(data)), '26.1')
  for (const c of checks) assert.equal(c.status, 'pass', c.detail)
  const first = data.data.entities[0]
  first.metadataKeys.push(first.metadataKeys[0])
  data.data.loginPacket.dimensionCodec['minecraft:chat_type'].entries.length = 0
  const changed = registryChecks(loader('26.1', data), '26.1')
  assert.deepEqual(changed.filter(c => c.status === 'fail').map(c => c.name), ['Indexes', 'Login fixture'])
  assert.throws(() => registryChecks(() => null, '26.1'))
  assert.equal(require('minecraft-data'), original)

  await assert.rejects(reviewedLoader({
    read: async path => (await src.read(path)) + (path === 'lib/loader.js' ? '\nthrow Error()' : '')
  }), /Unreviewed node-minecraft-data module/)
})

test('PR resolution is pinned once and all data paths stay within the selected repository', async () => {
  const requests = []
  const sha = 'abc1'.repeat(10)
  const request = async url => {
    requests.push(url)
    return url.includes('/pulls/') ? JSON.stringify({ head: { sha } }) : '{}'
  }
  const repo = await source('minecraft-data', '1358', request)
  await readFiles(repo, ['data/dataPaths.json', 'data/pc/26.4/protocol.json'])
  assert.equal(requests.length, 3)
  assert(requests.slice(1).every(url => url.includes('/' + sha + '/')))
  assert(repo.label().includes(sha))
  await assert.rejects(repo.read('../file'), /Invalid input file/)
  await assert.rejects(source('minecraft-data', '123', async () => '{"head":{"sha":"bad"}}'), /commit/)
  const pinned = await source('minecraft-data', sha, request)
  await pinned.read('data/dataPaths.json')
  assert.equal(requests.length, 4)
  assert(!requests.at(-1).includes('/pulls/'))
})
