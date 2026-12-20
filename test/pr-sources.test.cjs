'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { resolvePRs } = require('../lib/pr-sources.cjs')

const api = 'https://api.github.com/repos/PrismarineJS'
const bot = { repo: 'mineflayer', number: 1 }
const loader = { repo: 'node-minecraft-data', number: 2 }
const protocol = { repo: 'node-minecraft-protocol', number: 3 }
const head = 'a'.repeat(40)
const base = 'b'.repeat(40)
const pin = 'c'.repeat(40)
const tree = 'd'.repeat(40)
const pull = { title: 'Update', state: 'open', merged: false, draft: false, head: { sha: head }, base: { sha: base } }
const manifest = `https://raw.githubusercontent.com/PrismarineJS/mineflayer/${head}/package.json`

test('reads pinned metadata only and compares trees only for a differing supplied pin', async () => {
  const responses = new Map([
    [`${api}/mineflayer/pulls/1`, { ...pull, draft: true }],
    [manifest, {
      dependencies: {
        'minecraft-data': `https://codeload.github.com/Fork/node-minecraft-data/tar.gz/${head}`,
        'minecraft-protocol': `git+https://github.com/Fork/node-minecraft-protocol.git#${pin}`,
        'prismarine-item': `github:Fork/prismarine-item#${base.toUpperCase()}`,
        'prismarine-world': 'github:Fork/prismarine-world#main',
        'prismarine-block': `Fork/other#${pin}`,
        'prismarine-chat': `https://example.org/Fork/prismarine-chat/tar.gz/${head}`,
        'prismarine-windows': '^1.0.0'
      }
    }],
    [`${api}/node-minecraft-data/pulls/2`, { ...pull, state: 'closed', merged: true }],
    [`${api}/node-minecraft-data/git/trees/${head}`, { sha: head, tree: [{ path: 'minecraft-data', type: 'commit', mode: '160000', sha: pin }] }],
    [`${api}/node-minecraft-protocol/pulls/3`, { ...pull, state: 'closed' }],
    [`${api}/node-minecraft-protocol/git/commits/${pin}`, { sha: pin, tree: { sha: tree } }],
    [`${api}/node-minecraft-protocol/git/commits/${head}`, { sha: head, tree: { sha: tree } }]
  ])
  const calls = []
  const rows = await resolvePRs([bot, loader, protocol], async url => {
    calls.push(url)
    return JSON.stringify(responses.get(url))
  })
  assert.deepEqual(calls.sort(), [...responses.keys()].sort())
  const common = { title: 'Update', head, base, draft: false }
  assert.deepEqual(rows, [
    {
      ...bot,
      ...common,
      state: 'open',
      draft: true,
      pins: { 'node-minecraft-data': head, 'node-minecraft-protocol': pin, 'prismarine-item': base },
      pinTrees: { 'node-minecraft-protocol': tree }
    },
    { ...loader, ...common, state: 'merged', pins: { 'minecraft-data': pin } },
    { ...protocol, ...common, state: 'closed', pins: {}, tree }
  ])
})

test('isolates unavailable PRs from incomplete pin evidence without following malformed revisions', async () => {
  const calls = []
  const [unavailable, partial, invalid] = await resolvePRs([bot, loader, protocol], async url => {
    calls.push(url)
    if (url.endsWith('/pulls/1')) throw Error('GitHub returned HTTP 404')
    if (url.endsWith('/pulls/2')) return JSON.stringify(pull)
    if (url.endsWith('/pulls/3')) return JSON.stringify({ ...pull, base: { sha: 'main' } })
    return JSON.stringify({ tree: [{ path: 'minecraft-data', type: 'tree', mode: '040000', sha: head }] })
  })
  assert.match(unavailable.error, /404/)
  assert.equal(partial.head, head)
  assert.deepEqual(partial.pins, {})
  assert.match(partial.warnings[0], /submodule/)
  assert.match(invalid.error, /incomplete/)
  assert.equal(calls.length, 4)
})

test('an unavailable tree preserves the pin and leaves equivalence unverified', async () => {
  const [source, dependency] = await resolvePRs([bot, protocol], async url => {
    if (url.includes('/pulls/')) return JSON.stringify(pull)
    if (url === manifest) return JSON.stringify({ dependencies: { 'minecraft-protocol': `Fork/node-minecraft-protocol#${pin}` } })
    if (url.endsWith(pin)) return JSON.stringify({ sha: pin, tree: { sha: tree } })
    throw Error('Offline')
  })
  assert.equal(source.pins[protocol.repo], pin)
  assert.equal(source.pinTrees[protocol.repo], tree)
  assert.equal(dependency.tree, undefined)
  assert.match(dependency.warnings[0], /Git tree/)
})


test('retains branch and merge evidence from the existing REST response', async () => {
  for (const mergeable of [false, true, null]) {
    const [row] = await resolvePRs([protocol], async () => JSON.stringify({
      ...pull, merged: true, mergeable, merge_commit_sha: pin.toUpperCase(),
      base: { sha: base, ref: 'release/26.4' }, head: { sha: head, ref: 'User/Case-Sensitive' }
    }))
    assert.equal(row.baseRef, 'release/26.4')
    assert.equal(row.headRef, 'User/Case-Sensitive')
    assert.equal(row.mergeable, mergeable)
    assert.equal(row.mergeCommit, pin)
  }
  for (const ref of ['bad\nref', '../bad', 'bad.lock', 'bad ref', '@{bad', 'bad//ref']) {
    const [row] = await resolvePRs([protocol], async () => JSON.stringify({ ...pull, head: { sha: head, ref } }))
    assert.ok(row.error)
  }
  const [row] = await resolvePRs([protocol], async () => JSON.stringify({ ...pull, merge_commit_sha: pin }))
  assert.equal(row.mergeCommit, undefined)
})
