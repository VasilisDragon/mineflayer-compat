'use strict'

const { mkdir, mkdtemp, readFile, writeFile } = require('node:fs/promises')
const { dirname, join } = require('node:path')
const { classify } = require('./classify.cjs')
const { discover } = require('./discover.cjs')
const { viaGitHubCLI, download } = require('./pr-sources.cjs')
const { toolCredit, finishReport, clean, reportFor, escapeMarkdown } = require('./report.cjs')
const { review } = require('./review.cjs')

const scope = 'Synthetic data, registry, consumer and swing checks with this tool’s pinned packages. CI selection is static. No PR test execution, hosted CI results, installed stack or vanilla gameplay.'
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

async function synthetic (result, out, bot, loader, plan, run, request) {
  const { version, runs, problems } = result
  const files = {}
  async function capture (name, nodeMinecraftData, { revision, vendored = false, data }) {
    const raw = await run({ command: 'check', version, mineflayer: bot.head, nodeMinecraftData, minecraftData: revision, vendored, fingerprint: true })
    const report = reportFor(raw)
    const file = name + '.json'
    await save(join(out, file), report)
    files[name] = join(out, file)
    const { counts, sources, exitCode } = report
    runs.push({
      name,
      file,
      loader: nodeMinecraftData,
      data,
      revision,
      vendored,
      counts,
      exitCode,
      fingerprint: sources['Data inputs SHA-256'],
      findings: report.rows.flatMap(row => row.checks.filter(c => c.status !== 'pass'))
    })
    if (exitCode === 2 || counts.skip) problems.push('Missing synthetic evidence in ' + file + '.')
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

async function scan (opts, run, request = opts.via === 'gh' ? viaGitHubCLI : download) {
  const { version, focus = 'all', via, links, snapshot } = opts
  if (via && via !== 'gh') throw Error('Use --via gh for GitHub CLI reads.')
  if ([links, snapshot, opts.pr].filter(Boolean).length > 1) throw Error('Choose one of --pr, --links or --snapshot.')
  await mkdir(opts.out ? dirname(opts.out) : 'reports', { recursive: true })
  const out = opts.out ?? await mkdtemp(join('reports', 'scan-' + version + '-'))
  if (opts.out) await mkdir(out)
  const retry = 'Save one PR URL per line in prs.txt for the Mineflayer bot, node-minecraft-data loader and matching minecraft-data revision. ' +
    `Retry with node bin/mineflayer-compat.cjs scan --version ${version} --links prs.txt` +
    (via ? ' --via gh' : '') + (focus !== 'all' && /^[a-z]+$/.test(focus) ? ' --focus ' + focus : '')
  const result = {
    schemaVersion: 1,
    ...toolCredit,
    version,
    focus,
    scope,
    started: new Date().toISOString(),
    source: snapshot ? 'saved metadata' : links || opts.pr ? 'supplied links' : 'open PR search',
    runs: [],
    problems: []
  }
  try {
    let pr = opts.pr
    if (!pr && !links && !snapshot) {
      result.search = await discover({ version, via }, request)
      pr = result.search.links
    }
    const dir = join(out, 'plan')
    const plan = await classify({ version, pr, links, snapshot, focus, out: dir, openOnly: !!result.search }, request)
    const { prs } = JSON.parse(await readFile(join(dir, 'snapshot.json'), 'utf8'))
    const chosen = repo => prs.find(p => p.repo === repo && plan.decisions.some(d => d.id === repo + '#' + p.number && d.decision === 'selected'))
    const bot = chosen('mineflayer')
    result.decisions = plan.decisions.length
    result.selected = plan.decisions.filter(d => d.decision === 'selected').map(({ id, head }) => ({ id, head }))
    result.problems.push(...plan.issues)
    if (!plan.checks.length && (result.search || opts.pr)) {
      result.next = (opts.pr ? '--pr restricts the scan to the supplied URLs. ' : '') + retry
    }
    const missing = plan.decisions.filter(d => d.decision === 'blocked' || d.warnings?.length)
    if (missing.length) result.problems.push('Incomplete metadata for ' + missing.map(d => d.id).join(', ') + '.')
    if (bot) {
      try {
        const { inspectSelection } = require('./selection.cjs')
        // Walk only the exact same-repository links validated by the classifier.
        let ancestor = plan.decisions.find(d => d.id === 'mineflayer#' + bot.number)
        while (ancestor.parent) ancestor = plan.decisions.find(d => d.id === ancestor.parent)
        const base = prs.find(p => p.repo + '#' + p.number === ancestor.id).base
        const selection = await inspectSelection({ version, base, head: bot.head, via }, request)
        await save(join(out, 'selection.json'), { ...toolCredit, ...selection })
        result.selection = {
          base,
          head: bot.head,
          summary: selection.summary,
          exitCode: selection.exitCode,
          targetFilter: selection.targetFilter,
          gaps: [...new Set(selection.gaps.map(g => g.path))],
          unknown: selection.unknown
        }
        if (selection.exitCode === 2) result.problems.push('Test selection needs manual verification. See selection.json.')
      } catch {
        result.problems.push('Could not inspect test selection. Check access to the pinned diff and workflow.')
      }
    }
    if (plan.checks.length) await synthetic(result, out, bot, chosen('node-minecraft-data'), plan, run, request)
  } catch (error) {
    if (error.search) {
      result.search = error.search
      result.next = retry
    }
    result.problems.push(clean(error.message).slice(0, 350))
  }
  if (!result.review && !result.problems.length) result.problems.push('No verified stack to test.')
  const findings = result.selection?.exitCode === 1 || result.review?.exitCode === 1 ||
    result.runs.some(r => r.name === 'intended' && r.exitCode === 1)
  result.exitCode = result.problems.length ? 2 : findings ? 1 : 0
  result.status = ['no findings in scope', 'needs attention', 'incomplete'][result.exitCode]
  result.next ??= result.problems[0] || (result.review?.exitCode === 1
    ? 'Start with the candidate failure in review/tasks.json.'
    : result.selection?.exitCode === 1
      ? 'Check the missed test titles with the repository’s Mocha command, with and without the workflow filter.'
      : result.review?.verdict === 'existing_failures'
        ? 'Check the continuing failures in review/summary.md.'
        : 'Validate the intended dependencies and gameplay on a trusted installation.')
  await save(join(out, 'scan.json'), result)
  await writeFile(join(out, 'summary.md'), renderScan(result, 'markdown') + '\n', { flag: 'wx' })
  return { ...result, directory: out }
}

function renderScan (r, format = 'text') {
  const md = format === 'markdown'
  const esc = md ? escapeMarkdown : s => s
  const lines = [(md ? '# ' : '') + 'Java ' + r.version + ' · ' + r.status, '']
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
    const total = Object.values(run.counts).reduce((a, b) => a + b)
    const label = { 'bot-pin': 'Bot pin', intended: 'Proposed loader and its data', 'parent-control': 'Substituted data parent (diagnostic only)' }[run.name]
    lines.push('- ' + label + ' · ' + run.counts.pass + '/' + total + ' passed · loader ' + short(run.loader) + ' · ' +
      (run.vendored ? 'vendored tree ' : 'data ') + short(run.revision))
    for (const check of run.findings) lines.push('  - ' + check.status + ' · ' + esc(check.name) + ' · ' + esc(check.detail))
  }
  if (r.baseline) lines.push('', r.baseline)
  if (r.review) lines.push('Candidate review · ' + r.review.summary)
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
  return finishReport(lines, format)
}

module.exports = { scan, renderScan }
