'use strict'

const { readFile } = require('node:fs/promises')
const { toolCredit, escapeMarkdown, finishReport } = require('./report.cjs')
const { target, titleTags } = require('./classify.cjs')
const { packageName, failedJob } = require('./release-sources.cjs')
const { versions } = require('./versions.cjs')

const id = p => p.repo + '#' + p.number
const short = sha => sha?.slice(0, 8) ?? 'unknown'
const categories = ['localTests', 'consumerInstall', 'savedGameplay', 'liveGameplay', 'ciLog']

// A supplied observation is a scoped claim, never permission to execute a
// command, fetch a URL, clear a failed check or promote a diagnostic control.
async function readEvidence (file, version, prs) {
  const data = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''))
  if (data?.schemaVersion !== 1 || data.version !== version || !Array.isArray(data.observations) || !data.observations.length) {
    throw Error('Expected release evidence with schemaVersion 1, the scan version and observations.')
  }
  const heads = new Map(prs.filter(p => p.head).map(p => [id(p), p.head]))
  const label = value => typeof value === 'string' && value.trim() && value.length <= 180 && !/[\u0000-\u001f\u007f]/.test(value)
  return data.observations.map((row, index) => {
    const { kind, revisions, check, passed, total, job } = row ?? {}
    const refs = Object.entries(revisions ?? {})
    if (!categories.includes(kind) || !label(check) || !refs.length ||
        refs.some(([key, head]) => !heads.has(key) || heads.get(key) !== head) ||
        !Number.isSafeInteger(total) || total < 1 || !Number.isSafeInteger(passed) || passed < 0 || passed > total ||
        (kind === 'ciLog' && (refs.length !== 1 || typeof job !== 'string' || !/^https:\/\/github\.com\/PrismarineJS\/[\w.-]+\/actions\/runs\/\d+\/job\/\d+$/.test(job) ||
          job.split('/')[4] !== refs[0][0].split('#')[0]))) {
      throw Error('Invalid or stale release evidence at observation ' + (index + 1) + '. Check full PR heads, scope and counts.')
    }
    return { kind, revisions, check, passed, total, ...(kind === 'ciLog' ? { job } : {}) }
  })
}

// A source SHA match establishes publication of that revision only.
// A different SHA may still include the same work via a merge or cherry-pick.
function publication (repo, packages, sha, mergeCommit) {
  const name = packageName(repo)
  if (!name) return null
  const pkg = packages?.[repo]
  const head = pkg?.gitHead
  const match = !head ? 'unknown' : head === sha ? 'exact' : head === mergeCommit ? 'merge-commit' : 'different'
  return { name, latest: pkg?.version ?? null, gitHead: head ?? null, match }
}

function jobFailuresFor ({ id, head, hostedCI }, supplied) {
  const jobs = hostedCI.jobs.filter(failedJob)
  const groups = new Map()
  const ungrouped = []
  for (const { url, conclusion, log } of jobs) {
    const labels = new Set(supplied.filter(x => x.revisions[id] === head && x.job === url && x.passed < x.total).map(x => x.check))
    let observation
    if (log?.status === 'matched') {
      const { fingerprint, terminal, type, message, site } = log
      observation = { source: 'hosted', fingerprint, terminal, type, message, site }
    } else if (labels.size === 1) {
      observation = { source: 'supplied', check: [...labels][0] }
    } else {
      ungrouped.push({ url, conclusion, status: log?.status ?? 'not requested', ...(log?.timeouts && { timeouts: log.timeouts }) })
      continue
    }
    const key = JSON.stringify([conclusion, observation])
    if (!groups.has(key)) groups.set(key, { ...observation, conclusion, jobs: [], additionalExceptions: [] })
    groups.get(key).jobs.push(url)
    if (log?.additionalException) groups.get(key).additionalExceptions.push(url)
  }
  return { id, head, complete: hostedCI.complete, failed: jobs.length, groups: [...groups.values()], ungrouped }
}

function failureLines (jobFailures = [], markdown = true) {
  const lines = []
  const display = text => markdown ? escapeMarkdown(text).replace(/!/g, '\\!') : text
  for (const { id, complete, failed, groups, ungrouped } of jobFailures) {
    const prefix = '- ' + id + ' · '
    const total = '/' + failed + (complete ? ' failed ' : ' listed failed ') + (failed === 1 ? 'job' : 'jobs') + (complete ? '' : ' (partial)')
    for (const group of groups) {
      const { jobs, type, message, site, terminal, fingerprint } = group
      const label = group.source === 'supplied' ? 'supplied check · ' + group.check
        : 'Actions logs · ' + (terminal ? 'Exception during run · ' : '') + type +
          (message ? ' · ' + message : ' · signature ' + fingerprint.slice(0, 10)) + ' at ' + site
      const links = markdown ? ' · ' + jobs.map((url, i) => '[job ' + (i + 1) + '](' + url + ')').join(' ') : ''
      const extra = group.additionalExceptions.map(url => 'job ' + (jobs.indexOf(url) + 1))
      const affected = markdown ? extra.join(', ') : extra.length + (extra.length === 1 ? ' job' : ' jobs')
      lines.push(prefix + jobs.length + total + ' · ' + display(label) + links +
        (extra.length ? ' · Additional exception in ' + affected : ''))
    }
    if (ungrouped.length && (groups.length || ungrouped.some(j => j.status !== 'not requested'))) {
      const sample = ungrouped.find(j => j.url)?.url
      lines.push(prefix + ungrouped.length + total + ' ungrouped · ' + [...new Set(ungrouped.map(j => j.status))].join(', ') +
        (markdown && sample ? ' · [inspect job](' + sample + ')' : ''))
      for (const job of ungrouped) {
        for (const t of job.timeouts ?? []) {
          lines.push('  - ' + (markdown ? '[Job](' + job.url + ')' : job.url) + ' · ' +
            t.count + ' timeout ' + (t.count === 1 ? 'line' : 'lines') + ' at ' + t.ms + ' ms in ' + display(t.suite) + ' · first at line ' + t.firstLine)
        }
      }
    }
  }
  return lines
}

function releaseReport (scan, prs, plan, sources, observations = []) {
  const decisions = new Map(plan?.decisions.map(d => [d.id, d]))
  const rows = prs.map(p => {
    const decision = decisions.get(id(p))
    const ci = sources?.checks?.[id(p)]
    const checks = ci && ci.head === p.head && p.head ? ci : null
    return {
      id: id(p),
      state: p.state ?? 'unknown',
      draft: p.draft ?? null,
      head: p.head ?? null,
      headRef: p.headRef ?? null,
      base: p.base ?? null,
      baseRef: p.baseRef ?? null,
      parent: decision?.parent ?? null,
      titleMatch: decision?.packageVersion ? 'package' : p.head ? target(p.title, scan.version) : 'unknown',
      packageRelease: decision?.packageVersion ? sources?.releases?.[id(p)] ?? {
        name: packageName(p.repo), version: decision.packageVersion, gitHead: null, match: 'unknown'
      } : null,
      titleVersions: titleTags(p.title ?? '').map(([tag]) => tag),
      releaseEvidence: decision?.releaseEvidence ?? null,
      javaVersion: decision?.releaseEvidence ? scan.version : null,
      decision: decision?.decision ?? 'blocked',
      mergeable: p.mergeable ?? null,
      mergeCommit: p.mergeCommit ?? null,
      hostedCI: { state: checks?.state ?? 'unknown', complete: checks?.complete ?? false, cause: null, jobs: checks?.jobs ?? [] },
      npm: publication(p.repo, sources?.packages, p.head, p.mergeCommit)
    }
  })
  const dependencies = []
  for (const p of prs) {
    const decision = decisions.get(id(p))
    if (decision?.decision !== 'selected' && !decision?.packageVersion) continue
    for (const [repo, pin] of Object.entries(p.pins)) {
      const candidates = prs.filter(q => q.repo === repo && q.head)
      const exact = candidates.filter(q => q.head === pin)
      const tree = p.pinTrees?.[repo]
      const same = tree ? candidates.filter(q => q.tree === tree) : []
      const match = exact.length === 1 ? exact[0] : !exact.length && same.length === 1 ? same[0] : null
      dependencies.push({
        from: id(p),
        scope: decision.packageVersion ? 'package-pr-head' : 'selected',
        kind: p.repo === 'node-minecraft-data' ? 'submodule' : 'manifest',
        repo,
        pin,
        pr: match ? id(match) : null,
        match: !match ? 'unconfirmed' : match.head === pin ? 'commit' : 'same-tree',
        npm: publication(repo, sources?.packages, pin)
      })
    }
  }
  const active = rows.filter(r => r.decision !== 'excluded' && r.state === 'open')
  const conflicts = active.filter(r => r.mergeable === false).map(r => r.id)
  const failed = active.filter(r => r.hostedCI.state === 'failure').map(r => r.id)
  const unknown = active.filter(r => !r.hostedCI.complete || r.hostedCI.state === 'unknown').map(r => r.id)
  const unverified = dependencies.filter(d => d.scope === 'selected' && d.kind === 'manifest' && d.npm?.match !== 'exact').map(d => d.repo)
  const supplied = Object.fromEntries(categories.map(kind => [kind, observations.filter(x => x.kind === kind)]))
  supplied.ciLog = supplied.ciLog.map(x => {
    const row = rows.find(p => p.id === Object.keys(x.revisions)[0])
    return { ...x, listedAtHead: row.hostedCI.jobs.some(j => j.url === x.job) }
  })
  // Keep even excluded branches visible when reviewing multiple releases.
  // A supplied observation covers one job, never its siblings or a new head.
  const jobFailures = rows.map(p => jobFailuresFor(p, supplied.ciLog)).filter(p => p.failed)
  const failedWithoutLog = rows.filter(p => p.hostedCI.state === 'failure' &&
    !p.hostedCI.jobs.some(j => failedJob(j) && (j.log?.status === 'matched' || supplied.ciLog.some(x => x.job === j.url && x.revisions[p.id] === p.head)))
  ).map(p => p.id)
  const next = []
  if (scan.exitCode !== 0 || !scan.review) next.push(scan.next)
  if (conflicts.length) next.push('Refresh conflicting branches and recheck the resulting revisions: ' + conflicts.join(', ') + '.')
  if (failed.length) next.push('Inspect failing jobs individually. Local passes cannot clear hosted failures.')
  if (unverified.length) next.push('Compare the packed bot in a clean app and one with shared dependencies before replacing pins.')
  next.push('Check a fresh install and the affected behavior on this release and a prior supported version.')
  return {
    schemaVersion: 1,
    ...toolCredit('release evidence'),
    version: scan.version,
    protocol: versions.get(scan.version).protocol,
    started: scan.started,
    source: scan.source,
    ...(scan.target && { target: scan.target }),
    ...(scan.jobLogs && { jobLogs: true }),
    scanExitCode: scan.exitCode,
    metadata: sources ? 'GitHub Actions, npm versions and Git history' : 'not requested',
    problems: [...scan.problems, ...(sources?.problems ?? [])],
    prs: rows,
    dependencies,
    history: sources?.history ?? [],
    evidence: {
      staticSelection: scan.selection ? { ...scan.selection, executionVerified: false } : null,
      synthetic: scan.runs.map(({ name, loader, data, revision, counts, exitCode, findings }) => ({
        name, loader, data, revision, counts, exitCode, diagnostic: name === 'parent-control', findings: findings.map(x => x.name)
      })),
      supplied
    },
    review: { conflicts, failed, failedWithoutLog, jobFailures, unknown, unverified, next: next.filter(Boolean) }
  }
}

// Join on the release PR, since the loader's published data pin and its PR
// head can lead to different histories. npm latest is a separate observation.
function packageLines (packages, history) {
  if (!packages.length) return []
  const lines = []
  for (const { id, name, version, gitHead, match, dataPin } of packages) {
    const revision = 'npm gitHead ' + short(gitHead)
    const parts = [name + '@' + version]
    if (match === 'merge-commit') parts.push(revision + ' matches the merge of ' + id)
    else if (match === 'exact') parts.push(revision + ' matches the head of ' + id)
    else if (match === 'different') parts.push(revision + ' matches no known revision of ' + id)
    else parts.push('npm revision unknown for ' + id)
    const comparisons = history.filter(h => h.from === id)
    if (name === 'minecraft-data') parts.push('published data pin ' + short(dataPin))
    if (!comparisons.length) parts.push('merge ancestry unknown')
    for (const h of comparisons) {
      const relation = h.includesMerge === null ? 'ancestry unknown for' : h.includesMerge ? 'includes' : 'does not descend from'
      parts.push((h.repo === 'minecraft-data' ? 'data' : 'source') + ' history ' + relation + ' merge of ' + h.change)
    }
    lines.push('- ' + parts.join(' · '))
  }
  lines.push('', 'A package version alone cannot select a Java test stack. This scan does not test installed npm packages or gameplay.')
  return lines
}

function renderRelease (r) {
  const { conflicts, failed, failedWithoutLog, unknown, next } = r.review
  const list = ids => ids.length ? ids.join(', ') : 'none observed'
  const md = s => escapeMarkdown(s).replace(/!/g, '\\!')
  const packages = r.prs.filter(p => p.packageRelease).map(p => ({ id: p.id, ...p.packageRelease }))
  const lines = [
    '# Java ' + r.version + ' · dependencies and release evidence',
    '',
    ...(r.target ? ['Requested · ' + md(r.target.summary) + ' · See summary.md for the comparison.', ''] : []),
    'Protocol ' + r.protocol + ' · ' + r.started + ' · ' + r.source + ' · ' + r.metadata,
    '',
    'This is a review aid. A successful check does not establish merge readiness or npm support.',
    '',
    ...r.problems.map(s => '- Incomplete · ' + md(s)),
    '- Merge conflicts · ' + list(conflicts),
    '- Failed checks in scope, causes unverified · ' + list(failed),
    '- Failed PRs without a matched or supplied log for any failed job, including excluded PRs · ' + list(failedWithoutLog),
    '- Missing or partial check results in scope · ' + list(unknown) + '. Unknown status alone establishes no failure.',
    '',
    ...failureLines(r.review.jobFailures),
    '',
    ...(packages.length ? ['## Package releases', '', ...packageLines(packages, r.history), ''] : []),
    '## Next checks',
    ...next.map(s => '- ' + md(s)),
    '',
    '## Pull requests',
    '',
    '| PR | Revision | Source → target | Same-repo parent | Java evidence | Role | Merge conflicts | Actions | npm latest vs revision |',
    '|---|---|---|---|---|---|---|---|---|'
  ]
  const published = npm => !npm ? '—' : npm.latest ? md(npm.name + '@' + npm.latest) + ' · ' + npm.match : 'unknown'
  for (const p of r.prs) {
    const conflict = p.mergeable == null ? 'unknown' : p.mergeable ? 'no' : 'yes'
    const ref = p.id.replace('#', '/pull/')
    const evidence = p.packageRelease ? 'package version only' : p.javaVersion ? p.javaVersion + ' (' + p.releaseEvidence + ')'
      : p.titleVersions.length ? 'title only · ' + p.titleVersions.join(', ') : 'unconfirmed'
    lines.push('| [' + p.id + '](https://github.com/PrismarineJS/' + ref + ') | ' + short(p.head) +
      ' | ' + md(p.headRef ?? 'unknown') + ' → ' + md(p.baseRef ?? 'unknown') + ' | ' + (p.parent ?? '—') +
      ' | ' + evidence + ' | ' + p.decision + (p.draft ? ' (draft)' : '') +
      ' | ' + conflict + ' | ' + p.hostedCI.state + ' | ' + published(p.npm) + ' |')
  }
  lines.push('', '## Pinned dependencies', '')
  if (!r.dependencies.length) lines.push('No pins established.')
  for (const d of r.dependencies) {
    lines.push('- ' + d.from + (d.scope === 'package-pr-head' ? ' (release PR head)' : '') +
      ' · ' + d.kind + ' → ' + md(d.repo) + ' @ ' + short(d.pin) +
      ' · ' + (d.pr ?? 'no unique head or tree match') + ' (' + d.match + ') · ' + published(d.npm))
  }
  if (r.history.length) {
    lines.push('', '## Merge ancestry', '', 'A merge in history can be reverted later. Check the package contents and behavior separately.', '')
    for (const h of r.history) {
      const comparison = 'https://github.com/PrismarineJS/' + h.repo + '/compare/' + h.base + '...' + h.tip
      const verdict = h.includesMerge === null ? 'unknown ancestry relative to' : h.includesMerge ? 'includes' : 'does not descend from'
      lines.push('- ' + h.from + ' · ' + md(h.repo) + ' ' + short(h.tip) + ' · ' + verdict + ' merge of ' +
        h.change + ' (' + short(h.base) + ') · [compare](' + comparison + ')' +
        (h.includesMerge === null ? '' : ' · ' + h.ahead + ' ahead, ' + h.behind + ' behind'))
    }
  }
  lines.push('', 'A different npm gitHead does not rule out an included change. Inspect the actual installed package.',
    '', '## Evidence by source', '')
  if (r.evidence.staticSelection) lines.push('- ' + md(r.evidence.staticSelection.summary) + ' by this scan. Actual CI execution remains unverified.')
  else lines.push('- No static CI selection result.')
  if (!r.evidence.synthetic.length) lines.push('- No synthetic results.')
  for (const c of r.evidence.synthetic) {
    const total = Object.values(c.counts).reduce((n, x) => n + x, 0)
    lines.push('- Synthetic · ' + c.name + ' · ' + c.counts.pass + '/' + total + (c.diagnostic ? ' (diagnostic only)' : '') +
      (c.findings.length ? ' · ' + md(c.findings.join(', ')) : ''))
  }
  if (r.evidence.supplied.ciLog.length) lines.push('- Each log observation covers the linked job only. Local results cannot establish other failure causes or rule out code defects.')
  for (const [kind, rows] of Object.entries(r.evidence.supplied)) {
    if (!rows.length) lines.push('- ' + kind + ' · no supplied evidence')
    for (const x of rows) lines.push('- Supplied ' + kind + ' · ' + Object.keys(x.revisions).join(', ') +
      ' · ' + md(x.check) + ' · ' + x.passed + '/' + x.total +
      (x.job ? ' · [job](' + x.job + ')' + (x.listedAtHead ? ' listed at head' : ' unconfirmed at head') : ''))
  }
  lines.push('', '[Structured report](release.json) · [Scan summary](summary.md)')
  return finishReport(lines, 'markdown', r)
}

module.exports = { releaseReport, renderRelease, readEvidence, packageLines, failureLines }
