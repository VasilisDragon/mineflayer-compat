'use strict'

const { mkdir, readFile, writeFile, realpath, mkdtemp } = require('node:fs/promises')
const { existsSync } = require('node:fs')
const { join, dirname, resolve } = require('node:path')
const { hash } = require('node:crypto')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { review } = require('./review.cjs')
const { toolVersion, toolCredit, clean, reportFor } = require('./report.cjs')
const { versions, liveVersions } = require('./versions.cjs')
const { installedSources } = require('./sources.cjs')
const { snapshot, fingerprint, changes, apply } = require('./loop-workspace.cjs')

const execute = promisify(execFile)
const save = (file, data) => writeFile(file, JSON.stringify(data, null, 2) + '\n')
const read = async file => JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''))
const digest = data => hash('sha256', JSON.stringify(data))

function fields (obj, keys) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) || Object.keys(obj).some(k => !keys.includes(k))) throw Error('Invalid plan fields. Expected ' + keys.join(', '))
}

async function planFor (file) {
  const plan = await read(file)
  fields(plan, ['bot', 'loader', 'cases'])
  function local (p) {
    if (typeof p !== 'string' || !p.trim() || /^\w+:\/\//.test(p)) throw Error('Expected local paths in the loop plan.')
    return resolve(dirname(file), p)
  }
  plan.bot = local(plan.bot)
  if (plan.loader !== undefined) plan.loader = local(plan.loader)
  if (!Array.isArray(plan.cases) || !plan.cases.length) throw Error('The loop needs at least one case.')
  const names = new Set()
  for (const c of plan.cases) {
    fields(c, ['name', 'mode', 'version', 'guard', 'base', 'useLoader', 'serverJar', 'eulaFile', 'java', 'speedOnly'])
    if (typeof c.name !== 'string' || !/^[a-z0-9][a-z0-9 ._()-]{0,79}$/i.test(c.name) || c.name.trim() !== c.name || names.has(c.name)) throw Error('Each case needs a unique name.')
    names.add(c.name)
    const supported = c.mode === 'live' && c.speedOnly ? liveVersions : versions
    if (!supported.has(c.version) || !['check', 'live'].includes(c.mode)) throw Error('Choose a supported version and check or live mode.')
    for (const key of ['guard', 'useLoader', 'speedOnly']) {
      if (c[key] !== undefined && typeof c[key] !== 'boolean') throw Error('Use a boolean for ' + key)
    }
    if (c.useLoader && !plan.loader) throw Error('Missing loader path.')
    if (c.mode === 'live') {
      c.eulaFile = local(c.eulaFile)
      c.serverJar = local(c.serverJar)
      if (c.java !== undefined) c.java = local(c.java)
    } else if (['java', 'eulaFile', 'serverJar', 'speedOnly'].some(key => Object.hasOwn(c, key))) throw Error('Server options require live mode.')
  }
  for (const c of plan.cases) {
    if (c.base === undefined) continue
    const b = plan.cases.find(b => b.name === c.base)
    if (c.guard || !b?.guard || c.mode !== b.mode || c.version !== b.version) throw Error('A base must name a guard of the same version and mode.')
    if (Boolean(c.speedOnly) !== Boolean(b.speedOnly)) throw Error('Use the same speedOnly setting on both sides.')
  }
  if (plan.cases.every(c => c.guard)) throw Error('Select at least one case for investigation.')
  return plan
}

const roots = (plan, dir) => ({ bot: join(dir, 'bot'), loader: plan.loader && join(dir, 'loader') })

async function capture (plan, root, dest, run) {
  const { bot, loader } = roots(plan, root)
  await mkdir(dest)
  for (const [i, c] of plan.cases.entries()) {
    const opts = { command: c.mode, version: c.version, mineflayer: bot }
    if (c.mode === 'live') {
      Object.assign(opts, { serverJar: c.serverJar, eulaFile: c.eulaFile, java: c.java, speedOnly: c.speedOnly })
      if (c.useLoader) opts.minecraftData = loader
    } else {
      // Resolve a hoisted npm data package from the original install even when
      // the isolated copy lives outside that installation's resolution tree.
      const local = join(bot, 'node_modules', 'minecraft-data')
      const data = c.useLoader ? loader : existsSync(local) ? local : (await installedSources(plan.bot)).nodeMinecraftData
      opts.nodeMinecraftData = data
      opts.minecraftData = join(data, 'minecraft-data')
    }
    const report = reportFor(await run(opts))
    await save(join(dest, i + '.json'), report)
  }
}

async function compareRuns (plan, dir, before, after, run) {
  const cases = []
  for (const [i, c] of plan.cases.entries()) {
    const ref = join(before, i + '.json')
    if (after) {
      cases.push({ name: c.name, version: c.version, base: ref, candidate: join(after, i + '.json') })
    } else if (!c.guard || (await read(ref)).exitCode === 2) {
      const base = c.base && join(before, plan.cases.findIndex(b => b.name === c.base) + '.json')
      cases.push({ name: c.name, version: c.version, base, candidate: ref })
    }
  }
  const matrix = join(dir, 'matrix.json')
  await save(matrix, { cases })
  return review({ matrix, out: join(dir, 'report') }, run)
}

function result (initial, status, reason, proposals = []) {
  const exitCode = status === 'incomplete' ? 2 : ['awaiting_changes', 'rejected'].includes(status) ? 1 : 0
  const scope = status === 'incomplete' ? 'incomplete run' : proposals.some(p => p.review) ? 'change replay' : 'initial checks'
  return { schemaVersion: 1, ...toolCredit(scope, exitCode !== 2), status, reason, exitCode, initial, proposals }
}

function proposal (task) {
  return { id: task.id, targets: [task.check], status: 'awaiting_changes', reason: 'Waiting for a local edit.', files: [], patch: '', review: null }
}

async function prepare (plan, out, run) {
  const root = join(out, 'original')
  await snapshot(plan, root)
  const frozen = await fingerprint(root)
  const before = join(out, 'before')
  await capture(plan, root, before, run)
  const initial = await compareRuns(plan, out, before, null, run)
  if (await fingerprint(root) !== frozen) throw Error('Source files changed during the first capture.')
  if (initial.exitCode === 2) return result(initial, 'incomplete', 'Restore missing evidence before assigning any work.')
  if (!initial.tasks.length) {
    const failingGuards = []
    for (const [i, c] of plan.cases.entries()) {
      if (c.guard && (await read(join(before, i + '.json'))).exitCode === 1) failingGuards.push(c.name)
    }
    if (failingGuards.length) return result(initial, 'existing_failures', 'No new tasks. Check the failing controls in before/ for ' + failingGuards.join(', ') + '.')
    return result(initial, initial.verdict, 'No new failures in the selected cases. No worker was started.')
  }
  const state = { toolVersion, plan: digest(plan), frozen, before: await fingerprint(before), initial: digest(initial) }
  for (const task of initial.tasks) {
    const job = join(out, 'jobs', task.id)
    await mkdir(job, { recursive: true })
    await save(join(job, 'task.json'), task)
    await snapshot(roots(plan, root), join(job, 'work'))
  }
  await save(join(out, 'state.json'), state)
  return result(initial, 'awaiting_changes', 'Edit each isolated job under work, then run verify with the original plan.', initial.tasks.map(proposal))
}

async function validate (plan, out, initial) {
  const state = await read(join(out, 'state.json'))
  const original = join(out, 'original')
  if (state.toolVersion !== toolVersion || digest(plan) !== state.plan || digest(initial) !== state.initial ||
      await fingerprint(join(out, 'before')) !== state.before || await fingerprint(original) !== state.frozen) {
    throw Error('The original plan, CLI version, input snapshot or evidence changed. Start a fresh loop.')
  }
  return state
}

function judge (report, tasks) {
  if (report.exitCode === 2) return ['incomplete', 'The regression matrix did not complete.']
  if (report.exitCode === 1) return ['rejected', 'A previously passing check failed.']
  for (const task of tasks) {
    for (const o of task.observations) {
      const row = report.results.find(r => r.case === o.case && r.version === o.version && r.mode === task.mode)
      const check = row?.checks.find(c => c.name === task.check)
      if (!check || check.base?.status !== 'fail') return ['incomplete', 'Missing original failure for ' + task.check]
      if (check.change !== 'fixed') return ['rejected', task.check + ' still fails on ' + o.version + '.']
    }
  }
  return ['verified', 'All assigned failures cleared. No new failures in the matrix.']
}

async function replay (plan, out, round, p, tasks, run, expected, parts) {
  const original = join(out, 'original')
  const dir = join(round, p.id)
  const fresh = join(dir, 'work')
  await mkdir(dir)
  await snapshot(roots(plan, original), fresh)
  if (parts) {
    // Queue priority may differ from Git's path order. Apply each verified
    // patch separately and export one canonical diff of the resulting files.
    for (const part of parts) await apply(fresh, part.patch)
    Object.assign(p, await changes(original, fresh))
  } else {
    await apply(fresh, p.patch)
  }
  await writeFile(join(dir, 'changes.patch'), p.patch)
  const hash = await fingerprint(fresh)
  if (expected && expected !== hash) throw Error('The replayed patch does not reproduce the edited files.')
  // Validate the generated loader in the replay, away from the agent's copy.
  if (p.files.some(f => f.startsWith('loader/minecraft-data/') || f === 'loader/data.js')) {
    const cwd = join(fresh, 'loader')
    await execute(process.execPath, ['bin/generate_data.js'], { cwd, windowsHide: true, timeout: 90000 })
    if (hash !== await fingerprint(fresh)) throw Error('Regenerating the loader changed the proposal. Regenerate data.js before verification.')
  }
  const after = join(dir, 'after')
  await capture(plan, fresh, after, run)
  for (const [i, c] of plan.cases.entries()) {
    if (c.mode !== 'check') continue
    const base = await read(join(out, 'before', i + '.json'))
    const candidate = await read(join(after, i + '.json'))
    const pinned = c.useLoader ? ['Consumers'] : ['Consumers', 'Loader', 'Data 1']
    if (pinned.some(key => base.sources?.[key] !== candidate.sources?.[key])) throw Error('Pinned inputs changed during replay of ' + c.name + '.')
  }
  if (hash !== await fingerprint(fresh)) throw Error('Test execution modified the replayed files.')
  const report = await compareRuns(plan, dir, join(out, 'before'), after, run)
  const [status, reason] = judge(report, tasks)
  return { ...p, status, reason, review: report }
}

async function attempt (plan, out, round, task, run, worker) {
  const p = proposal(task)
  const job = join(out, 'jobs', task.id)
  const work = join(job, 'work')
  try {
    if (digest(await read(join(job, 'task.json'))) !== digest(task)) throw Error('The assigned task has changed.')
    if (worker) {
      try {
        await execute(process.execPath, [worker], { cwd: job, windowsHide: true, timeout: 900000, maxBuffer: 1024 * 1024 })
      } catch {
        throw Error('Local worker failed, timed out or exceeded its output limit. Inspect this job before verifying.')
      }
    }
    Object.assign(p, await changes(join(out, 'original'), work))
    if (!p.files.length) return { ...p, status: 'rejected', reason: 'No source changes to verify.' }
    return await replay(plan, out, round, p, [task], run, await fingerprint(work))
  } catch (error) {
    return { ...p, status: 'incomplete', reason: clean(error.message) }
  }
}

async function verify (plan, out, run, worker) {
  const initial = await read(join(out, 'report', 'review.json'))
  await validate(plan, out, initial)
  const round = await mkdtemp(join(out, 'attempt-'))
  const proposals = []
  for (const task of initial.tasks) proposals.push(await attempt(plan, out, round, task, run, worker))
  if (proposals.length > 1 && proposals.every(p => p.status === 'verified')) {
    const combined = {
      id: 'combined',
      targets: proposals.flatMap(p => p.targets),
      files: proposals.flatMap(p => p.files),
      patch: '',
      review: null
    }
    if (new Set(combined.files.map(f => f.toLowerCase())).size !== combined.files.length) {
      proposals.push({ ...combined, patch: '', status: 'incomplete', reason: 'Two proposals edit the same file. Reconcile them before a combined run.' })
    } else {
      try {
        proposals.push(await replay(plan, out, round, combined, initial.tasks, run, null, proposals))
      } catch (error) {
        proposals.push({ ...combined, status: 'incomplete', reason: clean(error.message) })
      }
    }
  }
  await validate(plan, out, initial)
  const incomplete = proposals.some(p => p.status === 'incomplete')
  const ok = proposals.length && proposals.every(p => p.status === 'verified')
  const status = incomplete ? 'incomplete' : ok ? 'verified' : 'rejected'
  const reason = incomplete
    ? 'Evidence or replay is incomplete. Inspect the affected job.'
    : ok
      ? 'Every assigned change passed a fresh replay. Review the patch and remaining failures before deciding.'
      : 'At least one proposal needs another edit. Earlier attempts are preserved.'
  const summary = result(initial, status, reason, proposals)
  await save(join(round, 'verification.json'), summary)
  return summary
}

async function loop (opts, run) {
  const out = resolve(opts.out)
  const plan = await planFor(opts.plan)
  const worker = opts.worker && await realpath(opts.worker)
  if (opts.command === 'loop') {
    await mkdir(dirname(out), { recursive: true })
    await mkdir(out)
  } else {
    await realpath(join(out, 'state.json'))
  }
  let answer
  try {
    if (opts.command === 'loop') answer = await prepare(plan, out, run)
    if (!answer || (worker && answer.status === 'awaiting_changes')) answer = await verify(plan, out, run, worker)
  } catch (error) {
    answer = result(null, 'incomplete', clean(error.message))
  }
  const { renderLoopHtml, renderLoopSummary } = require('./loop-report.cjs')
  await save(join(out, 'verification.json'), answer)
  await writeFile(join(out, 'index.html'), renderLoopHtml(answer))
  await writeFile(join(out, 'summary.md'), renderLoopSummary(answer))
  return answer
}

module.exports = { loop, judge }
