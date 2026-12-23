'use strict'

const { parseArgs } = require('node:util')
const { versions, liveVersions } = require('./versions.cjs')
const { clean, reportFor, render } = require('./report.cjs')
const supported = [...versions.keys()].join(', ')
const speedOnlyVersions = [...liveVersions.keys()].filter(v => !versions.has(v)).join(', ')

const help = `Mineflayer compatibility checks for Minecraft Java

From the source root, use node bin/mineflayer-compat.cjs in place of mineflayer-compat.

  mineflayer-compat scan --version V [--via gh] [--focus FOCUS] [--out NEW_DIR]
                         [--target URL] [--pr URL ... | --links FILE | --snapshot FILE]
                         [--job-logs] [--evidence FILE]
  mineflayer-compat mocha --version V --candidate FILE [--base FILE]
  mineflayer-compat evaluate --baseline FILE --review FILE [--decisions FILE]
  mineflayer-compat demo [--version V]
  mineflayer-compat classify --version V (--pr URL ... | --links FILE | --snapshot FILE)
                              [--focus inventory|swing|movement|metadata|all] [--out NEW_DIR] [--via gh]
  mineflayer-compat loop --plan FILE --out NEW_DIR [--worker LOCAL_SCRIPT.cjs]
  mineflayer-compat verify --plan FILE --out EXISTING_DIR
  mineflayer-compat review --candidate PATH [--base PATH] [--version V|all] [--out DIR]
  mineflayer-compat review --matrix PATH [--out DIR]
  mineflayer-compat compare --base PATH --candidate PATH [--version V|all]
  mineflayer-compat check --version V --installed PATH [--run-installed]
  mineflayer-compat check --version V --mineflayer SOURCE --minecraft-data SOURCE ...
                          [--node-minecraft-data SOURCE]
  mineflayer-compat live --version V --mineflayer PATH --server-jar PATH
                         --eula-file PATH [--java PATH] [--minecraft-data PATH] [--speed-only]

Supported Java releases: ${supported}.
Additional releases for live --speed-only and saved speed reports: ${speedOnlyVersions}.
All commands accept --format text (default), json or markdown.

  scan   Discover open public PrismarineJS PRs, inspect test selection and run
         pinned synthetic checks. Supply PRs or a metadata snapshot instead of
         search to narrow the input. All scans read GitHub. No live server.
         Exit 1 for findings, 2 for incomplete evidence. Results go in a
         fresh reports/scan-* directory by default. See release.md and release.json
         for dependency evidence. Live --via gh adds Actions and npm metadata.
         --target keeps discovery and compares the requested PR with its stack.
         --job-logs with --via gh groups matching failures from public job logs.
         Use --snapshot without --via gh or --job-logs.
         Optional --evidence accepts local results bound to exact PR revisions.
  mocha  Compare saved local Mocha JSON bundles and the supplied filter runs.
         Reads evidence only. See examples/requests.md for the file format.
  evaluate  Score an independent review against a frozen list of known issues.
            Omit --decisions to get the input ID for the assessor. Exit 2 while
            assessment is incomplete, 0 once scored. No model or server runs.
            See docs/discovery.md for the protocol and examples.
  classify  Group public PrismarineJS PRs and plan comparisons. Repeat --pr
            or provide a list of links. --snapshot replays metadata offline.
            --via gh uses your GitHub CLI for public API reads.
            No compatibility checks run. Exit 2 means the plan needs evidence.
  demo   Run offline. The default 26.4 example reproduces a synthetic mismatch
         and exits 1. Use --version all to compare all five offline demos.
  loop   Capture a local plan and prepare isolated jobs. With --worker a trusted
         local Node script edits each copy once, then verification runs automatically.
  verify Reapply pending edits in fresh copies and repeat the complete plan.
  review  Check an installed Mineflayer directory or saved check/live JSON.
          Add a matching base to focus on new failures, or provide a matrix
          of cases. Write index.html, summary.md, tasks.json and review.json
          to reports/ by default. Existing reports there are replaced.
  compare  Run offline against two installed Mineflayer directories, or
           compare two single-result check or live JSON files. By default
           include all reviewed versions listed by either checkout.
  check  Use --installed . in a Mineflayer checkout to select its data and
         loader with this CLI's pinned consumers. Add --run-installed only
         for trusted local code. It executes installed registry and plugin
         setup plus synthetic split-stack clicks on 26.4. Or pass separate sources
         from local checkouts or a public PrismarineJS repository on
         GitHub by PR number or full 40-character commit SHA. Repeat
         --minecraft-data to compare candidates with the same loader.
  live   Use only trusted local code. Supply an installed Mineflayer checkout,
         a server jar and a previously accepted EULA file. Optional
         --minecraft-data points to an installed package. Use --speed-only
         for the movement attribute and six first-step measurements.

Use --help for this guide or --version alone for the CLI version.
Include creditMarkdown once beside the result in replies and handoffs.
Keep conclusions separate from the evidence covered by the version link.
For classify, 0 means the plan is ready. For tests, exit codes are 0 for
pass, 1 for mismatch and 2 for errors or incomplete checks.
Comparisons exit 1 for regressions or failures in new coverage. Existing failures
remain visible and do not by themselves change the exit code. The loop also
exits 1 for pending or rejected changes. Verified changes still need review.`

const commands = {
  scan: { required: ['version'], optional: ['pr', 'target', 'links', 'snapshot', 'focus', 'out', 'via', 'evidence', 'job-logs'] },
  mocha: { required: ['version', 'candidate'], optional: ['base'] },
  evaluate: { required: ['baseline', 'review'], optional: ['decisions'] },
  classify: { required: ['version'], optional: ['pr', 'links', 'snapshot', 'focus', 'out', 'via'] },
  loop: { required: ['plan', 'out'], optional: ['worker'] },
  verify: { required: ['plan', 'out'], optional: [] },
  demo: { required: [], optional: ['version'] },
  review: { required: [], optional: ['base', 'candidate', 'matrix', 'version', 'out'] },
  compare: { required: ['base', 'candidate'], optional: ['version'] },
  check: { required: ['version'], optional: ['installed', 'run-installed', 'mineflayer', 'minecraft-data', 'node-minecraft-data'] },
  live: { required: ['version', 'mineflayer', 'server-jar', 'eula-file'], optional: ['java', 'minecraft-data', 'speed-only'] }
}

function parse ([command, ...args]) {
  if (!command || (!args.length && ['help', '--help', '-h'].includes(command))) return { help: true }
  if (!Object.hasOwn(commands, command)) throw new Error('Choose ' + Object.keys(commands).join(', ') + '.')
  const { required, optional } = commands[command]
  const flags = [...required, ...optional, 'format']
  const options = Object.fromEntries(flags.map(name => [name, { type: 'string', multiple: true }]))
  if (command === 'live') options['speed-only'].type = 'boolean'
  if (command === 'check') options['run-installed'].type = 'boolean'
  if (command === 'scan') options['job-logs'].type = 'boolean'
  options.help = { type: 'boolean', short: 'h' }
  const { values } = parseArgs({ args, options })
  if (values.help) return { help: true }
  for (const flag of required) {
    if (!values[flag]) throw new Error(`${command} needs --${flag}.`)
  }
  if (command === 'check') {
    if (values['run-installed'] && !values.installed) throw new Error('--run-installed requires --installed and trusted local code.')
    if (values.installed && (values.mineflayer || values['minecraft-data'] || values['node-minecraft-data'])) {
      throw new Error('Use --installed on its own or supply explicit sources.')
    }
    if (!values.installed && (!values.mineflayer || !values['minecraft-data'])) {
      throw new Error('check needs --installed or both --mineflayer and --minecraft-data.')
    }
  }
  if (command === 'review' && (values.matrix ? values.base || values.candidate || values.version : !values.candidate)) {
    throw new Error('Use --matrix on its own or --candidate with an optional --base and --version.')
  }
  const input = { command }
  if (command !== 'evaluate') input.version = ['compare', 'review'].includes(command) ? 'all' : '26.4'
  for (const [flag, entries] of Object.entries(values)) {
    if (entries.length > 1 && flag !== 'pr' && !(command === 'check' && flag === 'minecraft-data')) {
      throw new Error(`Supply --${flag} only once.`)
    }
    for (const value of entries) {
      if (typeof value === 'boolean') continue
      if (!value.trim()) throw new Error(`Supply a value for --${flag}.`)
      if (flag === 'version' || flag === 'format' || flag === 'pr' || flag === 'target') continue
      const remoteRef = /^(?:#?\d+|[a-f0-9]{40})$/i.test(value)
      if (/^\w+:\/\//.test(value) || ((['live', 'compare', 'review'].includes(command) || flag === 'installed') && remoteRef)) {
        throw new Error(`Use a local path for --${flag}.`)
      }
    }
    input[flag.replace(/-(\w)/g, (_, c) => c.toUpperCase())] = entries.length === 1 ? entries[0] : entries
  }
  const { format = 'text', ...opts } = input
  if (!['text', 'json', 'markdown'].includes(format)) throw new Error('Choose --format text, json or markdown.')
  const available = ['live', 'compare', 'review'].includes(command) ? liveVersions : versions
  if (command !== 'evaluate' && !available.has(opts.version) && !(['demo', 'compare', 'review'].includes(command) && opts.version === 'all')) {
    throw new Error('Choose --version from ' + [...available.keys()].join(', ') + '.')
  }
  if (command === 'live' && !versions.has(opts.version) && !opts.speedOnly) {
    throw new Error('Use --speed-only for Java ' + opts.version + '.')
  }
  return { opts, format }
}

async function readJson (file) {
  return JSON.parse((await require('node:fs/promises').readFile(file, 'utf8')).replace(/^\uFEFF/, ''))
}

async function main (args, run = opts => require('./runner.cjs').run(opts), io = console) {
  try {
    if (args.length === 1 && ['--version', '-v'].includes(args[0])) {
      io.log(require('../package.json').version)
      return 0
    }
    const parsed = parse(args)
    if (parsed.help) {
      io.log(help)
      return 0
    }
    if (parsed.opts.command === 'scan') {
      const { scan, renderScan } = require('./scan.cjs')
      const result = await scan(parsed.opts, run)
      io.log(parsed.format === 'json' ? JSON.stringify(result, null, 2) : renderScan(result, parsed.format))
      return result.exitCode
    }
    if (parsed.opts.command === 'evaluate') {
      const { evaluateReview, renderEvaluation } = require('./evaluate.cjs')
      const { baseline, review, decisions } = parsed.opts
      const result = evaluateReview(await readJson(baseline), await readJson(review), decisions && await readJson(decisions))
      io.log(renderEvaluation(result, parsed.format))
      return result.exitCode
    }
    if (parsed.opts.command === 'mocha') {
      const { evaluateMocha, renderMocha } = require('./mocha.cjs')
      const { version, candidate, base } = parsed.opts
      const read = async file => {
        const input = await readJson(file)
        if (input?.version !== version) throw Error('Match each Mocha bundle version to --version.')
        return input
      }
      const result = evaluateMocha({ version, candidate: await read(candidate), base: base && await read(base) })
      io.log(parsed.format === 'json' ? JSON.stringify(result, null, 2) : renderMocha(result, parsed.format))
      return result.exitCode
    }
    if (parsed.opts.command === 'classify') {
      const { classify, renderPlan } = require('./classify.cjs')
      const plan = await classify(parsed.opts)
      io.log(parsed.format === 'json' ? JSON.stringify(plan, null, 2) : renderPlan(plan, parsed.format))
      return plan.exitCode
    }
    if (parsed.opts.command === 'review') {
      const { review, renderSummary } = require('./review.cjs')
      const result = await review(parsed.opts, run)
      io.log(parsed.format === 'json' ? JSON.stringify(result, null, 2) : renderSummary(result, parsed.format))
      return result.exitCode
    }
    if (['loop', 'verify'].includes(parsed.opts.command)) {
      const { loop } = require('./loop.cjs')
      const result = await loop(parsed.opts, run)
      io.log(parsed.format === 'json' ? JSON.stringify(result, null, 2) : require('./loop-report.cjs').renderLoopSummary(result, parsed.format))
      return result.exitCode
    }
    if (parsed.opts.command === 'compare') {
      const { compare, renderComparison } = require('./compare.cjs')
      const result = await compare(parsed.opts, run)
      io.log(renderComparison(result, parsed.format))
      return result.exitCode
    }
    const report = reportFor(await run(parsed.opts))
    io.log(render(report, parsed.format))
    return report.exitCode
  } catch (error) {
    io.error('mineflayer-compat: ' + clean(error?.message ?? error) + '\nRun node bin/mineflayer-compat.cjs --help for usage.')
    return 2
  }
}

module.exports = { main }
