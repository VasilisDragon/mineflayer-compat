'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { inspectSelection } = require('../lib/selection.cjs')

const base = 'a'.repeat(40)
const head = 'b'.repeat(40)
const opts = { base, head, version: '26.4' }
const compare = `https://api.github.com/repos/PrismarineJS/mineflayer/compare/${base}...${head}`
const raw = `https://raw.githubusercontent.com/PrismarineJS/mineflayer/${head}/`
const file = 'test/gameplay.js'
const workflow = '.github/workflows/ci.yml'
const comparison = { base_commit: { sha: base }, commits: [{ sha: head }], total_commits: 1, files: [{ filename: file, status: 'added' }] }
const sources = {
  'lib/version.js': "const testedVersions = ['26.1', '26.4']; module.exports = { testedVersions }",
  'package.json': JSON.stringify({ scripts: { mocha_test: 'mocha --reporter ./test/common/durationsReporter.js --exit' } }),
  [workflow]: `on:
  pull_request:
jobs:
  PrepareSupportedVersions:
    outputs:
      matrix: \${{ steps.set-matrix.outputs.matrix }}
    steps:
    - id: set-matrix
      run: |
        node -e "
          const v = require('./lib/version').testedVersions;
          const groups = [];
          const SIZE = 4;
          for (let i = 0; i < v.length; i += SIZE) {
            groups.push({ versions: v.slice(i, i + SIZE).join(' ') });
          }
          console.log('matrix='+JSON.stringify({'include': groups}))
        " >> $GITHUB_OUTPUT
  MinecraftServer:
    needs: PrepareSupportedVersions
    strategy:
      matrix: \${{ fromJson(needs.PrepareSupportedVersions.outputs.matrix) }}
    steps:
    - run: |
        exit_code=0
        pids=""
        for v in \${{ matrix.versions }}; do
          TRACE="trace-\${v}.jsonl" DURATIONS="durations/durations-\${v}.json" npm run mocha_test -- --retries 3 -g "\${v}v" > "test-\${v}.log" 2>&1 &
          pids="$pids $!"
        done`,
  [file]: `throw Error('source must never run')
    // it('ignore comments', () => {})
    describe('26.4 gameplay', function () {
      describe('inventory', () => it('moves', async () => {}))
      it('26.1v only', () => {})
    })`
}

function reader (overrides = {}, changes = comparison) {
  const files = { ...sources, ...overrides }
  return async url => {
    if (url === compare) return JSON.stringify(changes)
    assert.ok(url.startsWith(raw))
    return files[url.slice(raw.length)]
  }
}

test('matches full titles against every matrix regex and distinguishes missing all filters from missing one', async () => {
  const result = await inspectSelection(opts, reader())
  assert.equal(result.exitCode, 1)
  assert.equal(result.status, 'measured')
  assert.equal(result.titleCount, 2)
  assert.equal(result.targetMatches, 0)
  assert.equal(result.gapCount, 1)
  assert.deepEqual(result.filters, ['26.1v', '26.4v'])
  assert.deepEqual(result.gaps, [{ path: file, line: 4, title: '26.4 gameplay inventory moves' }])
  assert.deepEqual(result.files[0].tests[1].matches, ['26.1v'])
  assert.match(result.summary, /0\/2.*26\.4v.*tests not run/)
  const tagged = await inspectSelection(opts, reader({ [file]: sources[file].replace('26.4 gameplay', '26x4v gameplay') }))
  assert.equal(tagged.exitCode, 0)
  assert.equal(tagged.targetMatches, 2)
  assert.equal(tagged.gapCount, 0)
})

test('does not infer generated tests or fetch nested paths, deleted files or non-tests', async () => {
  const files = [
    ...comparison.files,
    { filename: 'test/internalTest.js', status: 'modified' },
    { filename: 'test/externalTests/item.js', status: 'modified' },
    { filename: 'test/old.js', status: 'removed' },
    { filename: 'lib/other.js', status: 'added' }
  ]
  const read = reader({ 'test/internalTest.js': "for (const v of versions) describe(v, () => it('title', () => {}))" }, { ...comparison, files })
  const calls = []
  const result = await inspectSelection({ ...opts, version: '26.1' }, url => {
    calls.push(url)
    return read(url)
  })
  assert.equal(result.exitCode, 2)
  assert.equal(result.status, 'partial')
  assert.equal(result.titleCount, 2)
  assert.equal(result.targetMatches, 1)
  assert.equal(result.gapCount, 1)
  assert.equal(result.gaps[0].path, file)
  assert.match(result.summary, /partial.*1\/2.*2 unresolved files/)
  assert.deepEqual(result.unknown.map(item => item.path), ['test/internalTest.js', 'test/externalTests/item.js'])
  assert.deepEqual(calls, [compare, raw + workflow, raw + 'package.json', raw + 'lib/version.js', raw + file, raw + 'test/internalTest.js'])
  const none = await inspectSelection(opts, reader({}, { ...comparison, files: files.slice(-2) }))
  assert.equal(none.exitCode, 0)
  assert.equal(none.status, 'not_applicable')
  assert.equal(none.targetMatches, null)
  assert.match(none.summary, /not applicable/)
})

test('rejects changed command, inactive job, unknown matrix, dynamic titles and invalid sources', async () => {
  for (const change of [
    { [workflow]: sources[workflow].replace('npm run', '# npm run') },
    { [workflow]: sources[workflow].replace('needs:', 'if: false\n    needs:') },
    { [workflow]: sources[workflow].replace('testedVersions', 'otherVersions') },
    { 'package.json': sources['package.json'].replace('--exit', '--invert') },
    { 'lib/version.js': sources['lib/version.js'] + '; testedVersions.pop()' },
    { [file]: "describe('26.4v', () => it(name, () => {}))" },
    { [file]: "describe('async', async () => it('late', () => {}))" },
    { [file]: "it.skip('26.4v', () => {})" },
    { [file]: 'invalid(' }
  ]) {
    const result = await inspectSelection(opts, reader(change))
    assert.equal(result.exitCode, 2)
    assert.equal(result.status, 'unknown')
    assert.equal(result.titleCount, null)
    assert.equal(result.targetMatches, null)
    assert.equal(result.gapCount, null)
    assert.match(result.summary, /counts unknown/)
    assert.deepEqual(result.gaps, [])
  }
})

test('requires a complete comparison of the pinned commits before reading any source', async () => {
  for (const change of [
    { truncated: true }, { files: new Array(300).fill(comparison.files[0]) },
    { total_commits: 251 }, { base_commit: { sha: head } }, { commits: [{ sha: base }] }
  ]) {
    const calls = []
    const result = await inspectSelection(opts, async url => {
      calls.push(url)
      return JSON.stringify({ ...comparison, ...change })
    })
    assert.equal(result.exitCode, 2)
    assert.deepEqual(calls, [compare])
  }
})
