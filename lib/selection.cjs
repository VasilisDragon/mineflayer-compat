'use strict'

const acorn = require('acorn')
const yaml = require('yaml')
const { download, viaGitHubCLI } = require('./pr-sources.cjs')
const { listedVersions } = require('./runner.cjs')

const workflow = '.github/workflows/ci.yml'
const compare = 'https://api.github.com/repos/PrismarineJS/mineflayer/compare/'
const raw = 'https://raw.githubusercontent.com/PrismarineJS/mineflayer/'

// Recognize the matrix and launch loop from Mineflayer 9257eb2. Don't try
// to interpret changed shell commands or run the matrix generator.
const matrix = `node -e "
const v = require('./lib/version').testedVersions;
const groups = [];
const SIZE = 4;
for (let i = 0; i < v.length; i += SIZE) {
groups.push({ versions: v.slice(i, i + SIZE).join(' ') });
}
console.log('matrix='+JSON.stringify({'include': groups}))
" >> $GITHUB_OUTPUT`
const launch = `exit_code=0
pids=""
for v in \${{ matrix.versions }}; do
TRACE="trace-\${v}.jsonl" DURATIONS="durations/durations-\${v}.json" npm run mocha_test -- --retries 3 -g "\${v}v" > "test-\${v}.log" 2>&1 &
pids="$pids $!"
done`.split('\n')

function recognizedWorkflow (source) {
  const config = yaml.parse(source, { maxAliasCount: 0, logLevel: 'error' })
  const prepare = config?.jobs?.PrepareSupportedVersions
  const server = config?.jobs?.MinecraftServer
  if (!Array.isArray(prepare?.steps) || !Array.isArray(server?.steps)) return false
  const build = prepare.steps.filter(step => step.id === 'set-matrix')
  const start = server.steps.filter(step => step.run?.includes('mocha_test'))
  const action = expression => `\${{ ${expression} }}`
  if (config.on?.pull_request !== null || prepare.if !== undefined || server.if !== undefined ||
      build.length !== 1 || build[0].if !== undefined || start.length !== 1 || start[0].if !== undefined ||
      prepare.outputs?.matrix !== action('steps.set-matrix.outputs.matrix') ||
      server.needs !== 'PrepareSupportedVersions' ||
      server.strategy?.matrix !== action('fromJson(needs.PrepareSupportedVersions.outputs.matrix)')) return false
  const lines = run => run.split('\n').map(s => s.trim()).filter(s => s && !s.startsWith('#'))
  const commands = lines(start[0].run)
  return lines(build[0].run).join('\n') === matrix && launch.every((line, i) => line === commands[i]) &&
    commands.filter(line => line.includes('mocha_test')).length === 1
}

// Every BDD identifier must belong to a simple registration. A loop,
// computed title, modifier or alias leaves the file unclassified.
function literalTests (source, filters) {
  const pending = new Set()
  const tree = acorn.parse(source, {
    ecmaVersion: 'latest',
    sourceType: 'module',
    locations: true,
    onToken (token) {
      if (token.type.label === 'name' && /^(?:describe|it|context|specify|xdescribe|xit)$/.test(token.value)) pending.add(token.start)
    }
  })
  const tests = []
  function visit (call, prefix) {
    if (call?.type !== 'CallExpression' || call.callee.type !== 'Identifier' || call.arguments.length !== 2) return
    const kind = call.callee.name
    if (kind !== 'describe' && kind !== 'it') return
    const [label, fn] = call.arguments
    const name = label.type === 'TemplateLiteral' && !label.expressions.length ? label.quasis[0].value.cooked : label.value
    if (typeof name !== 'string' || !name || !['ArrowFunctionExpression', 'FunctionExpression'].includes(fn.type) ||
        fn.generator || (kind === 'describe' && fn.async)) return
    const title = prefix + name
    if (title.length > 1024 || tests.length >= 1000) return
    pending.delete(call.callee.start)
    if (kind === 'it') {
      const matches = filters.filter(re => re.test(title)).map(re => re.source)
      tests.push({ line: call.loc.start.line, title, matches })
    } else if (fn.body.type === 'BlockStatement') {
      for (const statement of fn.body.body) visit(statement.expression, title + ' ')
    } else visit(fn.body, title + ' ')
  }
  for (const statement of tree.body) visit(statement.expression, '')
  return pending.size || !tests.length ? null : tests
}

function changedTests ({ base_commit: baseCommit, commits, total_commits: total, files, truncated }, base, head) {
  // The compare endpoint caps the list of changed files at 300.
  if (truncated || !Array.isArray(files) || files.length >= 300 || !Array.isArray(commits) ||
      total !== commits.length || baseCommit?.sha !== base || commits.at(-1)?.sha !== head ||
      files.some(file => !file?.filename || typeof file.filename !== 'string' ||
        !['added', 'modified', 'renamed', 'copied', 'removed'].includes(file.status))) return null
  return files.filter(file => file.status !== 'removed' && /^test\/.*\.[cm]?js$/s.test(file.filename)).map(file => file.filename)
}

async function inspectSelection ({ version, base, head, via }, request = via === 'gh' ? viaGitHubCLI : download) {
  const result = {
    version,
    base,
    head,
    workflow,
    scope: 'Static title matching for changed top-level Mineflayer test files. No test execution or CI results.',
    status: 'unknown',
    titleCount: null,
    targetMatches: null,
    gapCount: null,
    filters: [],
    files: [],
    gaps: [],
    unknown: []
  }
  function incomplete (path, reason) {
    if (path) result.unknown.push({ path, reason })
    const summary = 'Static CI title check incomplete · ' + reason + ' · match and gap counts unknown · tests not run'
    return { ...result, exitCode: 2, summary }
  }
  if (![base, head].every(value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value)) ||
      typeof version !== 'string' || !/^\d+(?:\.\d+)+$/.test(version) || (via && via !== 'gh')) {
    return incomplete('compare', 'Expected a Java version and pinned Mineflayer commits')
  }
  let path = 'compare'
  try {
    const changes = await request(compare + base + '...' + head)
    const paths = changes.length <= 4 * 1024 * 1024 && changedTests(JSON.parse(changes), base, head)
    if (!paths || paths.length > 16) return incomplete(path, 'Incomplete or oversized comparison')
    if (!paths.length) {
      const summary = 'Static CI title check not applicable · no changed JavaScript tests at the head · tests not run'
      return { ...result, status: 'not_applicable', exitCode: 0, summary }
    }

    const read = async name => {
      path = name
      const source = await request(raw + head + '/' + name)
      if (source.length > 256 * 1024) throw Error('Large source')
      return source
    }
    if (!recognizedWorkflow(await read(workflow))) return incomplete(workflow, 'Unrecognized CI version job')
    const manifest = JSON.parse(await read('package.json'))
    result.script = manifest.scripts?.mocha_test
    if (manifest.mocha !== undefined || result.script !== 'mocha --reporter ./test/common/durationsReporter.js --exit') {
      return incomplete(path, 'Unrecognized Mocha command')
    }
    const versions = listedVersions(await read('lib/version.js'))
    if (!versions?.includes(version) || versions.length > 128 || versions.some(v => v.length > 32)) {
      return incomplete(path, 'Unrecognized version matrix or requested version missing')
    }
    result.filters = versions.map(v => v + 'v')
    result.targetFilter = version + 'v'
    // Mocha -g uses regular expressions, including the unescaped dots.
    const filters = result.filters.map(source => new RegExp(source))
    for (const path of paths) {
      if (!/^test\/[\w-][\w.-]*\.[cm]?js$/.test(path)) {
        result.unknown.push({ path, reason: 'Outside direct Mocha test files' })
        continue
      }
      try {
        const tests = literalTests(await read(path), filters)
        if (!tests) result.unknown.push({ path, reason: 'No simple tests or unsupported registrations' })
        else {
          result.files.push({ path, tests })
          for (const { line, title, matches } of tests) {
            if (!matches.length) result.gaps.push({ path, line, title })
          }
        }
      } catch {
        result.unknown.push({ path, reason: 'Could not read or parse test source' })
      }
    }
  } catch {
    return incomplete(path, 'Could not read or parse ' + path)
  }
  const tests = result.files.flatMap(file => file.tests)
  if (!tests.length) return incomplete(null, 'No supported test files')
  result.status = result.unknown.length ? 'partial' : 'measured'
  result.titleCount = tests.length
  result.targetMatches = tests.filter(test => test.matches.includes(result.targetFilter)).length
  result.gapCount = result.gaps.length
  const summary = [
    'Static CI filter check · Mocha test titles',
    result.status === 'partial' && 'partial counts for resolved files only',
    `${result.targetMatches}/${result.titleCount} match -g "${result.targetFilter}"`,
    `${result.gapCount} missed by all ${result.filters.length} version filters`,
    result.unknown.length && `${result.unknown.length} unresolved file${result.unknown.length === 1 ? '' : 's'}`,
    'tests not run'
  ].filter(Boolean).join(' · ')
  return { ...result, summary, exitCode: result.unknown.length ? 2 : result.gaps.length ? 1 : 0 }
}

module.exports = { inspectSelection }
