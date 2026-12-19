'use strict'

const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { test } = require('node:test')
const { main } = require('../lib/cli.cjs')

async function invoke (args, checks = [{ name: 'Registry', status: 'pass' }]) {
  const result = { stdout: '', stderr: '' }
  result.code = await main(args, async opts => {
    result.opts = opts
    if (checks instanceof Error) throw checks
    return {
      version: opts.version,
      mode: 'synthetic',
      sources: { bot: 'local', data: '/home/private/checkout' },
      rows: [{ name: 'Data 1', checks }]
    }
  }, {
    log: line => { result.stdout += line },
    error: line => { result.stderr += line }
  })
  return result
}

test('the executable exposes help, CLI version and usage errors', () => {
  const cli = require.resolve('../bin/mineflayer-compat.cjs')
  const run = arg => spawnSync(process.execPath, [cli, arg], { encoding: 'utf8', windowsHide: true })
  assert.match(run('--help').stdout, /--minecraft-data/)
  assert.equal(run('--version').stdout.trim(), require('../package.json').version)
  const invalid = run('check')
  assert.equal(invalid.status, 2)
  assert.match(invalid.stderr, /--version/)
  assert.equal(invalid.stdout, '')
})

test('demo defaults to 26.4 and shows the mismatch and its evidence', async () => {
  const { code, opts, stdout } = await invoke(['demo'], [
    { name: 'Swing', status: 'fail', detail: 'expected main_hand, emitted off_hand' }
  ])
  assert.deepEqual(opts, { command: 'demo', version: '26.4' })
  assert.equal(code, 1)
  assert.match(stdout, /Mismatch found/)
  assert.match(stdout, /FAIL +Swing .*expected main_hand, emitted off_hand/)
  assert.doesNotMatch(stdout, /private/)
  assert.equal((await invoke(['demo', '--version', '26.1'])).opts.version, '26.1')
})

test('check keeps PR, revision and path strings in order and emits a JSON report', async () => {
  const sha = 'Ab12'.repeat(10)
  const { code, opts, stdout, stderr } = await invoke([
    'check', '--version=26.1', '--mineflayer', '4263', '--minecraft-data', './first checkout',
    '--minecraft-data', sha, '--node-minecraft-data', '476', '--format', 'json'
  ], [{ name: 'Load', status: 'pass' }, { name: 'Live', status: 'skip', detail: 'offline' }])
  assert.deepEqual(opts, {
    command: 'check', version: '26.1', mineflayer: '4263', minecraftData: ['./first checkout', sha], nodeMinecraftData: '476'
  })
  assert.equal(code, 0)
  assert.equal(stderr, '')
  const report = JSON.parse(stdout)
  assert.equal(report.toolVersion, require('../package.json').version)
  assert.equal(report.exitCode, code)
  assert.deepEqual(report.counts, { pass: 1, fail: 0, skip: 1, error: 0 })
  assert.equal(report.rows[0].checks[1].detail, 'offline')
  assert.doesNotMatch(stdout, /private/)
})

const live = ['live', '--version', '26.4', '--mineflayer', './bot', '--server-jar', './server.jar', '--eula-file', './eula.txt']

test('live forwards local options and Markdown keeps each result on one row', async () => {
  const { code, opts, stdout } = await invoke([...live, '--minecraft-data', '../data', '--java', './jdk/bin/java', '--format=markdown'], [
    { name: 'Transfer', status: 'fail', detail: 'A | B\nrejected' },
    { name: 'Server', status: 'error', detail: 'Cannot read "D:\\private folder\\log"' }
  ])
  assert.deepEqual(opts, {
    command: 'live', version: '26.4', mineflayer: './bot', minecraftData: '../data', serverJar: './server.jar', eulaFile: './eula.txt', java: './jdk/bin/java'
  })
  assert.equal(code, 2)
  assert.match(stdout, /\*\*Incomplete\*\*/)
  assert.ok(stdout.includes('| **FAIL** | Transfer | A \\| B rejected |'))
  assert.doesNotMatch(stdout, /private/)
})

test('invalid or misplaced options stop before loading any source', async () => {
  for (const args of [
    ['demo', '--version', '26.2'], ['demo', '--format', 'html'], ['demo', '--mineflayer', '.'],
    ['check', '--version', '26.1', '--installed', '4263'],
    ['check', '--version', '26.1', '--installed', '.', '--minecraft-data', '1359'],
    ['check', '--version', '26.1', '--installed', '.', '--node-minecraft-data', '.'],
    ['check', '--version', 'all', '--mineflayer', '.', '--minecraft-data', '.'], ['live', '--version', 'all', ...live.slice(3)],
    ['check', '--version', '26.1', '--mineflayer', '.'], ['check', '--unknown'], ['demo', '--version'],
    ['demo', '--version', '26.1', '--version', '26.4'], live.slice(0, -2),
    [...live, '--node-minecraft-data', '.'], [...live, '--minecraft-data', '1358'],
    [...live, '--minecraft-data', 'a'.repeat(40)], [...live, '--java', 'https://example.org/java'],
    [...live, '--minecraft-data', 'a', '--minecraft-data', 'b']
  ]) {
    const { code, opts, stderr } = await invoke(args)
    assert.equal(code, 2, args.join(' '))
    assert.equal(opts, undefined)
    assert.ok(stderr)
  }
})

test('empty or skipped results and setup errors never report success', async () => {
  assert.equal((await invoke(['demo'], [])).code, 2)
  assert.equal((await invoke(['demo'], [{ name: 'Probe', status: 'skip' }])).code, 2)
  const { code, stdout, stderr } = await invoke(['demo'], new Error("Cannot read 'C:\\private\\data'"))
  assert.equal(code, 2)
  assert.equal(stdout, '')
  assert.match(stderr, /Cannot read/)
  assert.doesNotMatch(stderr, /private/)
})
