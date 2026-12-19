'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdir, mkdtemp, readFile, rm, symlink, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { snapshot, fingerprint, changes, apply } = require('../lib/loop-workspace.cjs')

async function workspace (t) {
  const root = await mkdtemp(join(tmpdir(), 'compat-copy-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const bot = join(root, 'source')
  const loader = join(root, 'registry')
  await mkdir(join(bot, 'node_modules', 'pkg'), { recursive: true })
  await mkdir(loader)
  await writeFile(join(bot, 'node_modules/pkg/index.js'), 'dependency')
  await writeFile(join(bot, 'index.js'), 'original\r\n')
  await writeFile(join(bot, '.gitignore'), '*.tmp\n')
  await writeFile(join(loader, '.gitignore'), 'data.js\n')
  for (const file of ['.git', '.npmrc', '.env.local']) await writeFile(join(bot, file), 'private')
  const base = join(root, 'base')
  const worker = join(root, 'worker')
  const sources = await snapshot({ bot, loader }, base)
  await snapshot(sources, worker)
  return { bot, base, worker, sources, fresh: join(root, 'fresh') }
}

test('a standalone Git patch reproduces additions, edits and deletions on a fresh snapshot', async t => {
  const { bot, base, worker, sources, fresh } = await workspace(t)
  for (const file of ['.git', '.npmrc', '.env.local']) await assert.rejects(readFile(join(sources.bot, file)), { code: 'ENOENT' })
  const digest = await fingerprint(base)
  await writeFile(join(worker, 'bot/index.js'), 'changed\r\n')
  await writeFile(join(worker, 'loader/data.js'), 'regenerated\n')
  await writeFile(join(worker, 'bot/new file.js'), 'new')
  const { patch, files } = await changes(base, worker)
  assert.deepEqual(files, ['bot/index.js', 'bot/new file.js', 'loader/data.js'])
  await snapshot(sources, fresh)
  await apply(fresh, patch)
  assert.equal(await fingerprint(fresh), await fingerprint(worker))
  await rm(join(worker, 'bot/new file.js'))
  await apply(fresh, (await changes(fresh, worker)).patch)
  assert.deepEqual(await changes(fresh, worker), { patch: '', files: [] })
  await assert.rejects(apply(fresh, patch))
  assert.equal(await fingerprint(base), digest)
  assert.equal(await readFile(join(bot, 'index.js'), 'utf8'), 'original\r\n')
})

test('reject ignored files, out-of-scope edits and dependency drift', async t => {
  const { bot, base, worker } = await workspace(t)
  for (const file of ['bot/local.tmp', 'outside.js', 'bot/.env']) {
    await writeFile(join(worker, file), 'change')
    await assert.rejects(changes(base, worker), /Ignored|Forbidden|Private/)
    await rm(join(worker, file))
  }
  await writeFile(join(worker, 'bot/node_modules/pkg/index.js'), 'changed')
  await assert.rejects(changes(base, worker), /Forbidden/)
  assert.notEqual(await fingerprint(base), await fingerprint(worker))
  assert.equal(await readFile(join(bot, 'node_modules/pkg/index.js'), 'utf8'), 'dependency')
})

test('reject directory links and remove an incomplete copy', async t => {
  const { bot, base, fresh } = await workspace(t)
  await symlink(base, join(bot, 'external'), 'junction')
  await assert.rejects(snapshot({ bot }, fresh), /Unsupported/)
  await assert.rejects(readFile(join(fresh, 'bot/index.js')), { code: 'ENOENT' })
})
