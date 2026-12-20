'use strict'

const { mkdir, mkdtemp, readFile, writeFile } = require('node:fs/promises')
const { dirname, join } = require('node:path')
const { classify, references } = require('./classify.cjs')
const { discover } = require('./discover.cjs')
const { viaGitHubCLI, download } = require('./pr-sources.cjs')
const { toolCredit, finishReport, clean, reportFor, escapeMarkdown } = require('./report.cjs')
const { review } = require('./review.cjs')
const { releaseReport, renderRelease, readEvidence, packageLines, failureLines } = require('./release.cjs')
const { fetchReleaseSources } = require('./release-sources.cjs')

function scanScope (result) {
  return [
    result.runs.length ? 'Synthetic data, registry, consumer and swing checks with this tool’s pinned packages.' : 'No synthetic results.',
    result.selection ? 'CI selection is static.' : 'No CI selection result.',
    result.jobLogs ? 'Public job log inspection requested. See release.md for coverage.' : 'No job logs requested.',
    'This scan runs no PR tests and does not exercise an installed stack or vanilla gameplay.'
  ].join(' ')
}

const short = sha => sha.slice(0, 8)
const save = (file, value) => writeFile(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })

async function botData (loader, request) {
  const response = JSON.parse(await request('https://api.github.com/repos/PrismarineJS/node-minecraft-data/git/trees/' + loader))
  const entry = response.tree?.find(item => item.path === 'minecraft-data')
  if (response.sha === loader && /^[0-9a-f]{40}$/.test(entry?.sha)) {
    if (entry.type === 'commit' && entry.mode === '160000') return { revision: entry.sha }
    if (entry.type === 'tree' && entry.mode === '040000') return { revision: entry.sha, vendored: true }
  }
  throw Error('Unable to verify the data in the bot’s pinned loader.')
}

async function probe (result, out, run, name, mineflayer, nodeMinecraftData, { revision, vendored = false, data }) {
  const raw = await run({ command: 'check', version: result.version, mineflayer, nodeMinecraftData, minecraftData: revision, vendored, fingerprint: true })
  const report = reportFor(raw)
  const file = name + '.json'
  await save(join(out, file), report)
  const { counts, sources, exitCode } = report
  if (exitCode === 2 || counts.skip) result.problems.push('Missing synthetic evidence in ' + file + '.')
  return {
    name, file, mineflayer, loader: nodeMinecraftData, data, revision, vendored, counts, exitCode,
    fingerprint: sources['Data inputs SHA-256'],
    findings: report.rows.flatMap(row => row.checks.filter(c => c.status !== 'pass'))
  }
}

async function synthetic (result, out, bot, loader, plan, run, request) {
  const { version, runs, problems } = result
  const files = {}
  async function capture (name, nodeMinecraftData, input) {
    const row = await probe(result, out, run, name, bot.head, nodeMinecraftData, input)
    files[name] = join(out, row.file)
    runs.push(row)
  }

  const pin = bot.pins['node-minecraft-data']
  if (pin && pin !== loader.head) {
    try {
      const input = await botData(pin, request)
      await capture('bot-pin', pin, input)
    } catch {
      problems.push('Could not read the bot’s pinned loader and data. The proposed stack can still be checked.')
    }
  }
  // These revisions come from the freshly validated classifier. Never execute
  // argument arrays from a saved plan or commands embedded in PR descriptions.
  for (const check of plan.checks) await capture(check.purpose, loader.head, check)
  const intended = runs.find(r => r.name === 'intended')
  const current = runs.find(r => r.name === 'bot-pin')
  result.baseline = !pin
    ? 'No exact loader pin in the bot manifest. Candidate only.'
    : pin === loader.head
      ? 'The proposed loader is already pinned by the bot.'
      : current?.fingerprint && intended.fingerprint
        ? 'Bot pin and intended loader read ' + (current.fingerprint === intended.fingerprint ? 'identical' : 'different') + ' parsed data inputs for these checks.'
        : 'Cannot compare the data read by the bot pin and proposed loader.'
  // The deliberately substituted parent is never the rollout baseline.
  const checked = await review({ version, base: files['bot-pin'], candidate: files.intended, out: join(out, 'review') }, run)
  result.review = { summary: checked.summary, exitCode: checked.exitCode, verdict: checked.verdict }
  if (checked.exitCode === 2) problems.push('Review incomplete. See review/summary.md.')
}

// Follow only edges proven by full base/head equality in this snapshot. A
// dependency pin or a similar branch name is not evidence of ancestry.
function locateTarget (result, plan) {
  const target = result.target
  const row = plan.decisions.find(d => d.id === target.id)
  if (!row?.head || !row.releaseEvidence) {
    target.summary = target.id + ' · ' + (row?.reason ?? 'Missing from the supplied scope.')
    result.problems.push(target.summary)
    return
  }
  const chain = [row]
  while (true) {
    const children = plan.decisions.filter(d => d.parent === chain.at(-1).id)
    if (!children.length) break
    if (children.length > 1) {
      result.problems.push('Multiple branches build on ' + chain.at(-1).id + '. Supply the intended branch explicitly.')
      break
    }
    chain.push(children[0])
  }
  target.chain = chain.map(({ id, head, decision, binding }) => ({ id, head, decision, binding }))
  target.summary = target.chain.map(p => p.id + ' @ ' + short(p.head) + ' (' + p.decision + ')').join(' → ')
  if (row.role !== 'source') {
    target.summary += ' · metadata only. The synthetic suite does not execute this PR.'
  } else if (!plan.checks.length || !chain.some(d => d.decision === 'selected')) {
    result.problems.push('No verified synthetic comparison for ' + target.id + '.')
  } else if (row.decision === 'selected') {
    target.run = 'intended'
  } else if (row.decision === 'control') {
    target.run = 'parent-control'
  } else {
    target.run = 'requested'
  }
}

async function selectionFor (version, base, head, via, request, file) {
  const { inspectSelection } = require('./selection.cjs')
  const s = await inspectSelection({ version, base, head, via }, request)
  await save(file, { ...toolCredit('static CI selection', s.exitCode !== 2), ...s })
  return {
    base, head, status: s.status, summary: s.summary, exitCode: s.exitCode,
    targetFilter: s.targetFilter, titleCount: s.titleCount, targetMatches: s.targetMatches,
    gapCount: s.gapCount, gaps: [...new Set(s.gaps.map(g => g.path))], unknown: s.unknown
  }
}

async function scan (opts, run, request = opts.via === 'gh' ? viaGitHubCLI : download, npmRequest) {
  const { version, focus = 'all', via, links, snapshot } = opts
  if (via && via !== 'gh') throw Error('Use --via gh for GitHub CLI reads.')
  if (opts.jobLogs && (!via || snapshot)) throw Error('Use --job-logs with --via gh on a live scan.')
  const [wanted] = opts.target ? references([opts.target]) : []
  if ([links, snapshot, opts.pr].filter(Boolean).length > 1) throw Error('Choose one of --pr, --links or --snapshot.')
  await mkdir(opts.out ? dirname(opts.out) : 'reports', { recursive: true })
  const out = opts.out ?? await mkdtemp(join('reports', 'scan-' + version + '-'))
  if (opts.out) await mkdir(out)
  const targetUrl = wanted && 'https://github.com/PrismarineJS/' + wanted.repo + '/pull/' + wanted.number
  const retry = 'Save one PR URL per line in prs.txt for the Mineflayer bot, node-minecraft-data loader and matching minecraft-data revision. ' +
    (wanted ? 'Include ' + targetUrl + ' in that file. ' : '') +
    `Retry with node bin/mineflayer-compat.cjs scan --version ${version} --links prs.txt` +
    (wanted ? ' --target ' + targetUrl : '') +
    (opts.jobLogs ? ' --job-logs' : '') +
    (via ? ' --via gh' : '') + (focus !== 'all' && /^[a-z]+$/.test(focus) ? ' --focus ' + focus : '')
  const result = {
    schemaVersion: 1,
    version,
    focus,
    started: new Date().toISOString(),
    source: snapshot ? 'saved metadata' : links || opts.pr ? 'supplied links' : 'open PR search',
    ...(opts.jobLogs && { jobLogs: true }),
    ...(wanted && { target: { id: wanted.repo + '#' + wanted.number, summary: wanted.repo + '#' + wanted.number + ' · unverified' } }),
    runs: [],
    problems: []
  }
  let plan
  let prs = []
  let observations = []
  try {
    let pr = opts.pr
    if (!pr && !links && !snapshot) {
      result.search = await discover({ version, via, allowEmpty: !!wanted }, request)
      pr = result.search.links
      if (wanted && !pr.includes(targetUrl)) {
        if (pr.length === result.search.limit) {
          result.next = retry
          throw Error(pr.length + ' matches plus the requested PR exceed the limit of ' + result.search.limit + '.')
        }
        pr = [...pr, targetUrl]
      }
    }
    const dir = join(out, 'plan')
    plan = await classify({ version, pr, links, snapshot, focus, out: dir, openOnly: !!result.search }, request)
    prs = JSON.parse(await readFile(join(dir, 'snapshot.json'), 'utf8')).prs
    const chosen = repo => prs.find(p => p.repo === repo && plan.decisions.some(d => d.id === repo + '#' + p.number && d.decision === 'selected'))
    const bot = chosen('mineflayer')
    result.decisions = plan.decisions.length
    result.selected = plan.decisions.filter(d => d.decision === 'selected').map(({ id, head }) => ({ id, head }))
    result.problems.push(...plan.issues)
    if (wanted) locateTarget(result, plan)
    if (opts.evidence) {
      try {
        observations = await readEvidence(opts.evidence, version, prs)
      } catch (error) {
        result.problems.push(error.message.startsWith('Invalid or stale') ? error.message : 'Cannot read release evidence. Check its schema and Java version.')
      }
    }
    if (!plan.checks.length && (result.search || opts.pr)) {
      result.next = (opts.pr ? '--pr restricts the scan to the supplied URLs. ' : '') + retry
    }
    const missing = plan.decisions.filter(d => d.decision === 'blocked' || d.warnings?.length)
    if (missing.length) result.problems.push('Incomplete metadata for ' + missing.map(d => d.id).join(', ') + '.')
    if (bot) {
      try {
        // Walk only the exact same-repository links validated by the classifier.
        let ancestor = plan.decisions.find(d => d.id === 'mineflayer#' + bot.number)
        while (ancestor.parent) ancestor = plan.decisions.find(d => d.id === ancestor.parent)
        const base = prs.find(p => p.repo + '#' + p.number === ancestor.id).base
        result.selection = await selectionFor(version, base, bot.head, via, request, join(out, 'selection.json'))
        if (result.selection.exitCode === 2) result.problems.push('Test selection needs manual verification. See selection.json.')
      } catch {
        result.problems.push('Could not inspect test selection. Check access to the pinned diff and workflow.')
      }
    }
    const loader = chosen('node-minecraft-data')
    const target = result.target
    const original = wanted && prs.find(p => p.repo === wanted.repo && p.number === wanted.number)
    if (target?.chain && original.repo === 'mineflayer' && original.head !== bot?.head) {
      try {
        target.selection = await selectionFor(version, original.base, original.head, via, request, join(out, 'requested-selection.json'))
        if (target.selection.exitCode === 2) result.problems.push('Verify requested-selection.json manually.')
      } catch {
        result.problems.push('Could not inspect test selection for ' + target.id + '.')
      }
    }
    if (plan.checks.length) await synthetic(result, out, bot, loader, plan, run, request)
    if (target?.run === 'requested') {
      const requestedLoader = original.repo === 'node-minecraft-data' ? original : loader
      const revision = original.repo === 'minecraft-data' ? original.head : requestedLoader.pins['minecraft-data']
      if (!revision) result.problems.push('Cannot confirm the requested loader’s data revision.')
      else {
        const mineflayer = original.repo === 'mineflayer' ? original.head : bot.head
        target.probe = await probe(result, out, run, 'requested', mineflayer, requestedLoader.head, { revision })
      }
    }
  } catch (error) {
    if (error.search) {
      result.search = error.search
      result.next = retry
    }
    result.problems.push(clean(error.message).slice(0, 350))
  }
  if (!result.review && !result.problems.length) result.problems.push('No verified stack to test.')
  const findings = result.target?.selection?.exitCode === 1 || result.target?.probe?.exitCode === 1 ||
    result.selection?.exitCode === 1 || result.review?.exitCode === 1 ||
    result.runs.some(r => r.name === 'intended' && r.exitCode === 1)
  result.exitCode = result.problems.length ? 2 : findings ? 1 : 0
  const checks = []
  if (result.runs.length) checks.push('synthetic PR checks')
  if (result.selection || result.target?.selection) checks.push('static CI selection')
  Object.assign(result, toolCredit(checks.join(' and ') || 'PR metadata only', result.exitCode !== 2 && checks.length > 0))
  result.status = ['no findings in scope', 'needs attention', 'incomplete'][result.exitCode]
  result.scope = plan ? scanScope(result) : 'Stopped before testing. No synthetic checks or static CI selection ran.'
  if (result.target?.probe?.exitCode === 1 || result.target?.selection?.exitCode === 1) {
    result.next = 'Inspect the requested PR findings separately from the selected stack.'
  }
  result.next ??= result.problems[0] || (result.review?.exitCode === 1
    ? 'Start with the candidate failure in review/tasks.json.'
    : result.selection?.exitCode === 1
      ? 'Check the missed test titles with the repository’s Mocha command, with and without the workflow filter.'
      : result.review?.verdict === 'existing_failures'
        ? 'Check the continuing failures in review/summary.md.'
        : 'Validate the intended dependencies and gameplay on a trusted installation.')
  // Keep a missing CI read separate from a failed compatibility probe.
  const sources = via && !snapshot && prs.length ? await fetchReleaseSources(prs, { request, npmRequest, plan, jobLogs: opts.jobLogs }) : null
  const release = releaseReport(result, prs, plan, sources, observations)
  await save(join(out, 'release.json'), release)
  await writeFile(join(out, 'release.md'), renderRelease(release) + '\n', { flag: 'wx' })
  result.release = {
    file: 'release.json',
    packages: release.prs.filter(p => p.packageRelease).map(p => ({ id: p.id, ...p.packageRelease })),
    history: release.history,
    conflicts: release.review.conflicts,
    failed: release.review.failed,
    jobFailures: release.review.jobFailures,
    unknown: release.review.unknown,
    unverified: release.review.unverified,
    problems: sources?.problems ?? []
  }
  await save(join(out, 'scan.json'), result)
  await writeFile(join(out, 'summary.md'), renderScan(result, 'markdown') + '\n', { flag: 'wx' })
  return { ...result, directory: out }
}

function renderScan (r, format = 'text') {
  const md = format === 'markdown'
  const esc = md ? escapeMarkdown : s => s
  const lines = [(md ? '# ' : '') + 'Java ' + r.version + ' · ' + r.status, '']
  function describe (label, run) {
    const total = Object.values(run.counts).reduce((a, b) => a + b)
    const link = md ? '[' + label + '](' + run.file + ')' : label
    lines.push('- ' + link + ' · ' + run.counts.pass + '/' + total + ' passed' +
      (run.exitCode === 2 || run.counts.skip ? ' · incomplete' : '') +
      ' · bot ' + short(run.mineflayer) + ' · loader ' + short(run.loader) + ' · ' +
      (run.vendored ? 'vendored tree ' : 'data ') + short(run.revision))
    for (const check of run.findings) lines.push('  - ' + check.status + ' · ' + esc(check.name) + ' · ' + esc(check.detail))
  }
  if (r.target) {
    const t = r.target
    lines.push('Requested · ' + esc(t.summary))
    for (const p of t.chain ?? []) {
      if (p.binding) lines.push('- ' + p.id + ' vs bot pin ' + short(p.binding.pin) + ' · ' + p.binding.match)
    }
    if (t.selection) lines.push(md ? '[Requested PR titles](requested-selection.json) · ' + esc(t.selection.summary) : 'Requested PR titles · ' + t.selection.summary)
    if (t.probe) describe('Requested PR with proposed inputs', t.probe)
    if (t.run && !t.probe && !r.runs.some(run => run.name === t.run)) lines.push('Requested check unavailable.')
    if (t.run === 'parent-control') lines.push('The requested data is the diagnostic substitution below.')
    if (t.run === 'intended') lines.push('The proposed combination below includes the requested revision.')
    lines.push('', (md ? '## ' : '') + 'Selected stack', '')
  }
  if (r.selection) {
    lines.push(esc(r.selection.summary))
    lines.push('Mineflayer diff · ' + short(r.selection.base) + ' → ' + short(r.selection.head))
    for (const file of r.selection.gaps) lines.push('- ' + esc(file) + ' · unmatched test titles')
    lines.push('')
  }
  if (r.decisions) {
    if (r.search) {
      lines.push('GitHub search hits · ' + r.search.scanned + ' · PRs classified after release filtering · ' + r.decisions)
    } else {
      lines.push(r.decisions + (r.decisions === 1 ? ' PR' : ' PRs') + ' from ' + r.source)
    }
    lines.push('Selected revisions · ' + r.selected.length + ' · Focus · ' + r.focus)
    for (const p of r.selected) lines.push('- ' + p.id + ' @ ' + short(p.head))
  }
  if (r.runs.length) lines.push('', (md ? '## ' : '') + 'Synthetic checks', '')
  for (const run of r.runs) {
    const label = { 'bot-pin': 'Bot pin', intended: 'Proposed loader and its data', 'parent-control': 'Substituted data parent (diagnostic only)' }[run.name]
    describe(label, run)
  }
  if (r.baseline) lines.push('', r.baseline)
  if (r.review) lines.push('Candidate review · ' + r.review.summary)
  if (r.release) {
    const { conflicts, failed, unknown, unverified, problems } = r.release
    lines.push('', (md ? '## ' : '') + 'Release evidence · separate from scan exit')
    lines.push(...packageLines(r.release.packages, r.release.history))
    for (const h of r.release.history) {
      if (r.release.packages.some(p => p.id === h.from)) continue
      if (h.includesMerge) lines.push(h.from + ' · ' + h.repo + ' ' + short(h.tip) + ' includes the merge of ' + h.change + ' in its history')
    }
    if (conflicts.length) lines.push('Conflicts · ' + conflicts.join(', '))
    if (failed.length) lines.push('Failed checks · ' + failed.join(', ') + ' · causes unverified')
    if (r.release.jobFailures?.length) lines.push(...failureLines(r.release.jobFailures, md))
    if (unknown.length || problems.length) lines.push('Partial metadata · ' + unknown.length + ' PRs without complete checks · ' + problems.length + ' read errors')
    if (unverified.length) lines.push('Manifest pins without an exact npm match · ' + unverified.length)
    lines.push(md ? '[Dependencies and release](release.md) · [Release JSON](release.json)' : 'See release.md and release.json in the report directory.')
  }
  if (r.problems.length) {
    lines.push('', (md ? '## ' : '') + 'Incomplete evidence', '')
    for (const issue of r.problems) lines.push('- ' + esc(issue))
  }
  lines.push('', r.scope)
  for (const warning of r.search?.warnings ?? []) lines.push(warning)
  if (r.next !== r.problems[0]) lines.push('', 'Next step · ' + esc(r.next))
  if (md) {
    lines.push('', ['[Scan JSON](scan.json)', r.decisions && '[All PR decisions](plan/summary.md)',
      r.selection && '[Test selection](selection.json)', r.review && '[Synthetic comparison](review/index.html)'].filter(Boolean).join(' · '))
  } else if (r.directory) lines.push('', 'Report · ' + join(r.directory, 'summary.md'))
  return finishReport(lines, format, r)
}

module.exports = { scan, renderScan }
