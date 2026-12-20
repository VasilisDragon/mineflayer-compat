'use strict'

const { createHash } = require('node:crypto')
const { stripVTControlCharacters } = require('node:util')
const { download, loaderPin } = require('./pr-sources.cjs')

const packagesByRepo = new Map([
  ['node-minecraft-data', 'minecraft-data'],
  ['node-minecraft-protocol', 'minecraft-protocol'],
  ...['mineflayer', 'protodef', 'prismarine-block', 'prismarine-chunk', 'prismarine-entity',
    'prismarine-item', 'prismarine-physics', 'prismarine-recipe', 'prismarine-registry',
    'prismarine-windows', 'prismarine-world'].map(name => [name, name])
])
const checkRepos = new Set([...packagesByRepo.keys(), 'minecraft-data', 'minecraft-data-generator'])
const failure = new Set(['action_required', 'cancelled', 'failure', 'stale', 'startup_failure', 'timed_out'])
const conclusions = new Set([...failure, 'neutral', 'skipped', 'success'])
const failedJob = job => failure.has(job.conclusion)
const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/i.test(value) ? value.toLowerCase() : null

function packageName (repo) {
  return packagesByRepo.get(repo) ?? null
}

function checkUrl (value, repo) {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    const prefix = '/prismarinejs/' + repo + '/'
    if (url.origin === 'https://github.com' && !url.username && !url.password &&
        url.pathname.toLowerCase().startsWith(prefix) &&
        /^(?:actions\/runs|runs)\/\d+(?:\/job\/\d+)?$/.test(url.pathname.slice(prefix.length))) {
      return url.origin + url.pathname
    }
  } catch {}
  return null
}

async function readChecks (repo, head, request) {
  const checks = { head, state: 'unknown', jobs: [], complete: false }
  const endpoint = 'https://api.github.com/repos/PrismarineJS/' + repo + '/commits/' + head + '/check-runs?filter=latest&per_page=100'
  const { total_count: total, check_runs: runs } = JSON.parse(await request(endpoint))
  if (!Array.isArray(runs) || !Number.isSafeInteger(total) || total < 0) return checks

  let complete = total === runs.length && runs.length <= 100
  const pending = new Set(['queued', 'in_progress', 'requested', 'waiting', 'pending'])
  let hasPending = false
  const seen = new Set()
  for (const run of runs.slice(0, 100)) {
    if (sha(run?.head_sha) !== head || typeof run.app?.slug !== 'string') {
      complete = false
      continue
    }
    if (run.app.slug !== 'github-actions') continue
    if (typeof run.name !== 'string' || !run.name.trim() ||
        !(run.status === 'completed' ? conclusions.has(run.conclusion) : pending.has(run.status) && run.conclusion === null)) {
      complete = false
      continue
    }
    const url = checkUrl(run.html_url, repo)
    const job = url?.match(/\/job\/(\d+)$/)?.[1]
    if (job && seen.has(job)) {
      complete = false
      continue
    }
    if (job) seen.add(job)
    checks.jobs.push({ name: run.name, conclusion: run.conclusion, url })
    if (pending.has(run.status)) hasPending = true
  }
  checks.complete = complete
  // An incomplete page can establish a failure, but cannot clear a revision.
  if (checks.jobs.some(failedJob)) checks.state = 'failure'
  else if (!complete) return checks
  else if (hasPending) checks.state = 'pending'
  else if (checks.jobs.some(job => job.conclusion === 'success')) checks.state = 'success'
  return checks
}

// Mocha can run repeatedly within a job. Prefer its explicit exceptions with
// a test frame and flag other exceptions that lack an identifiable test site.
function summarizeLog (body) {
  if (!body || Buffer.byteLength(body) > 4 * 1024 * 1024) return { status: 'unavailable' }
  const lines = body.split(/\r?\n/, 60001)
  if (lines.length > 60000) return { status: 'limit' }
  const errors = new Map()
  const timeouts = new Map()
  let additionalException = false
  let error
  for (const [index, raw] of lines.entries()) {
    const line = stripVTControlCharacters(raw).trim().replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z\s+/, '')
    // Mocha timeouts can end in Node timer frames. Count the observations
    // separately. A shared file and duration do not identify the same test.
    const timeout = /^Error: Timeout of (\d{1,10})ms exceeded\..*\(([^()]+)\)$/.exec(line)
    if (timeout) {
      const file = timeout[2].replaceAll('\\', '/')
      const suite = /(?:^|\/)((?:tests?|spec)\/(?:[\w.-]+\/){0,10}[\w.-]+\.[cm]?[jt]s)$/.exec(file)?.[1]
      if (suite && suite.length <= 140 && !file.includes('/node_modules/') && !file.includes('../')) {
        const key = suite + ':' + timeout[1]
        if (timeouts.size < 10 || timeouts.has(key)) {
          if (!timeouts.has(key)) timeouts.set(key, { suite, ms: Number(timeout[1]), count: 0, firstLine: index + 1 })
          timeouts.get(key).count++
        }
      }
    }
    const match = /^(?:Exception during run:\s*)?((?:Type|Range|Reference|Syntax|Assertion|URI|Eval)?Error)(?: \[\w+\])?: (.+)$/.exec(line)
    if (match) {
      if (error?.terminal) additionalException = true
      error = { line, index, type: match[1], text: match[2], terminal: line.startsWith('Exception during run:') }
      continue
    }
    if (!error) continue
    if (index - error.index > 20 || !line.startsWith('at ')) {
      if (error.terminal) additionalException = true
      error = null
      continue
    }
    const path = line.replaceAll('\\', '/')
    const site = !path.includes('/node_modules/') && /[ /(]((?:tests?|spec)\/(?:[\w.-]+\/){0,10}[\w.-]+\.[cm]?[jt]s:\d+:\d+)\)?$/.exec(path)?.[1]
    if (!site || site.includes('../') || site.length > 140) continue
    const fingerprint = createHash('sha256').update(error.line + '\n' + site).digest('hex')
    const safe = /^(?:(?:\[Prismarine-chunk\] )?No chunk implementation for (?:pc|bedrock) \d+(?:\.\d+){1,3} found|Do not have data for \d+(?:\.\d+){1,3})$/.test(error.text)
    errors.set(fingerprint, { terminal: error.terminal, type: error.type,
      message: safe ? error.text : null, site, errorLine: error.index + 1, siteLine: index + 1 })
    error = null
  }
  if (error?.terminal) additionalException = true
  if (!errors.size) return timeouts.size ? { status: 'timeouts', timeouts: [...timeouts.values()] } : { status: 'unrecognized' }
  const candidates = [...errors.values()].filter(e => errors.size === 1 || e.terminal)
  if (candidates.length !== 1) return { status: 'ambiguous' }
  const fingerprint = createHash('sha256').update([...errors.keys()].sort().join()).digest('hex')
  return { status: 'matched', fingerprint, additionalException, ...candidates[0] }
}

async function readJobLogs (byHead, checks, request) {
  const tasks = []
  for (const { repo, ids } of byHead.values()) {
    for (const job of checks[ids[0]].jobs.filter(failedJob)) {
      const number = job.url?.match(/\/job\/(\d+)$/)?.[1]
      if (!number || tasks.length >= 40) {
        job.log = { status: number ? 'limit' : 'missing-link' }
        continue
      }
      tasks.push(async () => {
        try {
          job.log = summarizeLog(await request('https://api.github.com/repos/PrismarineJS/' + repo + '/actions/jobs/' + number + '/logs'))
        } catch {
          job.log = { status: 'unavailable' }
        }
      })
    }
  }
  await runTasks(tasks)
}

async function readPackage (name, tag, npmRequest) {
  const data = JSON.parse(await npmRequest('https://registry.npmjs.org/' + name + '/' + tag))
  if (data.name !== name || typeof data.version !== 'string' ||
      !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(data.version) ||
      (tag !== 'latest' && data.version !== tag)) throw Error('Invalid package metadata')
  return { name, version: data.version, gitHead: sha(data.gitHead) }
}

// A merge can be a squash. Compare the recorded merge, never an assumed parent.
async function compareMerge (repo, base, tip, request) {
  if (base === tip) return { includesMerge: true, ahead: 0, behind: 0 }
  const url = 'https://api.github.com/repos/PrismarineJS/' + repo + '/compare/' + base + '...' + tip + '?per_page=1'
  const { base_commit: start, merge_base_commit: common, ahead_by: ahead, behind_by: behind, status } = JSON.parse(await request(url))
  if (sha(start?.sha) !== base || !sha(common?.sha) || !Number.isSafeInteger(ahead) || ahead < 0 ||
      !Number.isSafeInteger(behind) || behind < 0 || (common.sha === base) !== (behind === 0) ||
      status !== (behind ? (ahead ? 'diverged' : 'behind') : 'ahead') || (!behind && !ahead)) {
    throw Error('Inconsistent merge comparison')
  }
  return { includesMerge: behind === 0, ahead, behind }
}

async function runTasks (tasks) {
  const problems = []
  let next = 0
  await Promise.all(Array.from({ length: Math.min(tasks.length, 4) }, async () => {
    while (next < tasks.length) {
      const index = next++
      problems[index] = await tasks[index]()
    }
  }))
  return problems.filter(Boolean)
}

async function fetchReleaseSources (prs, { request = download, npmRequest = download, plan, jobLogs = false } = {}) {
  const checks = {}
  const packages = {}
  const releases = {}
  const history = []
  const decisions = new Map(plan?.decisions.map(d => [d.id, d]))
  const id = p => p.repo + '#' + p.number
  const repos = new Set()
  const tasks = []
  const byHead = new Map()
  for (const row of prs) {
    if (!checkRepos.has(row.repo)) continue
    repos.add(row.repo)
    if (row.repo === 'mineflayer') {
      for (const repo of Object.keys(row.pins ?? {})) if (packageName(repo)) repos.add(repo)
    }
    const head = sha(row.head)
    if (!head || !Number.isSafeInteger(row.number) || row.number <= 0) continue
    const key = row.repo + '/' + head
    if (!byHead.has(key)) byHead.set(key, { repo: row.repo, head, ids: [] })
    byHead.get(key).ids.push(row.repo + '#' + row.number)
    const version = decisions.get(id(row))?.packageVersion
    const name = packageName(row.repo)
    if (name && /^\d+\.\d+\.\d+$/.test(version)) {
      const release = releases[id(row)] = { name, version, gitHead: null, match: 'unknown' }
      tasks.push(async () => {
        try {
          const pkg = await readPackage(name, version, npmRequest)
          if (!pkg.gitHead) throw Error('Missing publication SHA')
          release.gitHead = pkg.gitHead
          release.match = pkg.gitHead === head ? 'exact' : pkg.gitHead === row.mergeCommit ? 'merge-commit' : 'different'
        } catch {
          return 'Unavailable npm revision for ' + name + '@' + version
        }
        if (row.repo === 'node-minecraft-data' && release.match !== 'different') {
          try {
            release.dataPin = release.gitHead === head && row.pins?.['minecraft-data']
              ? row.pins['minecraft-data'] : await loaderPin(release.gitHead, request)
          } catch {
            return 'Unconfirmed data submodule for ' + name + '@' + version
          }
        }
      })
    }
  }
  for (const { repo, head, ids } of byHead.values()) {
    tasks.push(async () => {
      let info
      try {
        info = await readChecks(repo, head, request)
      } catch {
        info = { head, state: 'unknown', jobs: [], complete: false }
      }
      for (const id of ids) checks[id] = info
      if (!info.complete) return 'Incomplete GitHub Actions metadata for ' + ids.join(', ') + ' at ' + head
    })
  }
  for (const repo of repos) {
    const name = packageName(repo)
    if (!name) continue
    tasks.push(async () => {
      try {
        packages[repo] = await readPackage(name, 'latest', npmRequest)
      } catch {
        return 'Unavailable npm latest metadata for ' + name
      }
    })
  }
  const problems = await runTasks(tasks)
  if (jobLogs) await readJobLogs(byHead, checks, request)
  // Bound the cross product of releases and merged changes in a supplied list.
  const comparisons = new Map()
  for (const row of prs) {
    const release = releases[id(row)]
    const tips = []
    if (release?.match === 'exact' || release?.match === 'merge-commit') {
      tips.push([row.repo, release.gitHead])
      if (release.dataPin) tips.push(['minecraft-data', release.dataPin])
    } else if (row.repo === 'node-minecraft-data' && decisions.get(id(row))?.decision === 'selected') {
      tips.push(['minecraft-data', row.pins?.['minecraft-data']])
    }
    for (const [repo, tip] of tips) {
      if (!sha(tip)) continue
      for (const pr of prs) {
        if (pr.repo !== repo || pr.state !== 'merged' || !sha(pr.mergeCommit) || !decisions.get(id(pr))?.releaseEvidence) continue
        const base = pr.mergeCommit
        const check = { from: id(row), change: id(pr), repo, base, tip, includesMerge: null }
        history.push(check)
        const key = repo + '/' + base + '...' + tip
        if (!comparisons.has(key)) comparisons.set(key, [])
        comparisons.get(key).push(check)
      }
    }
  }
  const limit = 40
  if (comparisons.size > limit) problems.push('Merge comparisons limited to ' + limit + '. Remaining ancestry is unknown.')
  problems.push(...await runTasks([...comparisons.values()].slice(0, limit).map(group => async () => {
    const { repo, base, tip } = group[0]
    try {
      const result = await compareMerge(repo, base, tip, request)
      for (const check of group) Object.assign(check, result)
    } catch {
      return 'Unavailable merge comparison for ' + repo + ' ' + base + '...' + tip
    }
  })))
  return { checks, packages, releases, history, problems }
}

module.exports = { fetchReleaseSources, packageName, failedJob }
