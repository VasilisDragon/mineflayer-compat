'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { evaluateMocha, renderMocha } = require('../lib/mocha.cjs')

// Synthetic records use the standard JSON reporter's separate event lists.
function report (...entries) {
  const raw = { tests: [], passes: [], failures: [], pending: [] }
  for (const [fullTitle, event = 'passes', currentRetry = 0] of entries) {
    const hook = event === 'hook'
    const title = hook ? fullTitle : fullTitle.split(' ').at(-1)
    const err = hook || event === 'failures' ? { message: 'failed', stack: '/private/stack' } : {}
    const row = { title, fullTitle, currentRetry, err }
    if (!hook) raw.tests.push(structuredClone(row))
    raw[hook ? 'failures' : event].push(row)
  }
  raw.stats = Object.fromEntries(Object.entries(raw).map(([key, rows]) => [key, rows.length]))
  return raw
}

const side = (tests, filtered = tests) => ({ tests, filtered: [{ grep: 'swing', report: filtered }] })
const evaluate = (candidate, base) => evaluateMocha({ version: '26.4', candidate, base })

test('an empty filter with zero failures still exposes uncovered tests', () => {
  const candidate = side(report(['main swing'], ['off swing']), report())
  candidate.filtered[0].grep = '26.4v'
  const result = evaluate(candidate)
  assert.equal(result.exitCode, 1)
  assert.match(result.creditMarkdown, /^Verified by \[mineflayer-compat v.* · local Mocha results$/)
  assert.ok(renderMocha(result).endsWith(result.creditMarkdown))
  assert.deepEqual(result.candidate.unselected, ['main swing', 'off swing'])
  assert.match(result.summary, /2\/2 passed unfiltered · 0\/2 titles selected .*26\.4v.*selection gap/)
  assert.match(renderMocha(result), /Hosted CI execution is unverified/)
  assert.equal(evaluate(side(report())).exitCode, 2)
})

test('overlapping filters count distinct titles and compare by filter, independent of order', () => {
  const first = report(['main swing'])
  const both = report(['main swing'], ['off swing'])
  const candidate = side(both, first)
  candidate.filtered[0].grep = '^main'
  candidate.filtered.push({ grep: 'main', report: first })
  assert.equal(evaluate(candidate).exitCode, 1)
  candidate.filtered[0].grep = '/swing/i'
  candidate.filtered[0].report = both
  const base = { tests: both, filtered: candidate.filtered.toReversed() }
  const result = evaluate(candidate, base)
  assert.equal(result.exitCode, 0)
  assert.equal(result.candidate.selected, 2)
  assert.ok(renderMocha(result).includes('/swing/i'))
  base.filtered = [{ grep: 'main', report: first }, { grep: 'other', report: report() }]
  assert.throws(() => evaluate(candidate, base), /same Mocha filters/)
})

test('compare full titles even with equal pass counts and identical short titles', () => {
  const before = report(['main swing', 'failures'], ['off swing'])
  const after = report(['off swing', 'failures'], ['main swing'])
  const result = evaluate(side(after), side(before))
  assert.equal(result.exitCode, 1)
  const changes = result.comparisons[0].checks.map(row => [row.fullTitle, row.change])
  assert.deepEqual(changes, [['off swing', 'regression'], ['main swing', 'fixed']])
  assert.equal(evaluate(side(before), side(before)).exitCode, 0)
  assert.match(renderMocha(evaluate(side(before), side(before))), /existing · fail → fail/)
  assert.equal(evaluate(side(after)).exitCode, 1)
  assert.equal(evaluate(side(before), side(report(['other swing']))).exitCode, 2)
})

test('a failure only under the filter cannot hide behind a clean unfiltered run', () => {
  const pass = report(['main swing'])
  const fail = report(['main swing', 'failures', 3])
  const result = evaluate(side(pass, fail), side(pass))
  assert.equal(result.exitCode, 1)
  assert.equal(result.comparisons[1].checks[0].change, 'regression')
  assert.equal(result.candidate.filtered[0].report.retries, 3)
  assert.equal(evaluate(side(pass), side(pass, fail)).exitCode, 0)
})

test('skips, passes after retry, duplicates and hook aborts remain incomplete on either side', () => {
  const pass = report(['main swing'])
  for (const [raw, pattern] of [
    [report(['main swing', 'pending']), /pending/],
    [report(['main swing', 'passes', 2]), /pass after retry/],
    [report(['main swing'], ['main swing']), /duplicate/],
    [report(['"before all" hook for "swing"', 'hook']), /failed hook/]
  ]) {
    const candidate = side(pass, raw)
    const result = evaluate(candidate)
    assert.equal(result.exitCode, 2)
    assert.match(renderMocha(result), pattern)
    assert.equal(evaluate(side(pass), candidate).exitCode, 2)
  }
})

test('reject missing or contradictory captures before making comparisons', () => {
  const good = report(['main swing'])
  for (const candidate of [
    {}, { tests: good, filtered: [] }, { ...side(good), version: '26.1' },
    { tests: good, filtered: [...side(good).filtered, ...side(good).filtered] },
    side(good, report(['other swing'])), side(good, { ...good, stats: { ...good.stats, passes: 0 } }),
    side({ ...good, passes: [], stats: { ...good.stats, passes: 0 } }),
    side({ ...good, passes: [{ ...good.passes[0], currentRetry: 1 }] }),
    side(report(['main swing', 'passes', -1]))
  ]) assert.throws(() => evaluate(candidate))
})

test('file checks discard private roots and assertion stacks and Markdown quotes titles', () => {
  const capture = file => {
    const raw = report(['<main> swing', 'failures'])
    raw.tests[0].file = raw.failures[0].file = file
    return raw
  }
  const left = capture('/private/base/test/gameplay.js')
  const right = capture('C:/private/candidate/test/gameplay.js')
  const result = evaluate(side(right), side(left))
  assert.equal(result.candidate.file, 'gameplay.js')
  assert.doesNotMatch(JSON.stringify(result), /private/)
  assert.doesNotMatch(renderMocha(result), /<main>/)
  assert.throws(() => evaluate(side(right, left)), /one Mocha file/)
  assert.throws(() => evaluate(side(right), side(capture('/private/other.js'))), /filenames differ/)
})

test('flag changed test inputs without discarding comparable titles', () => {
  const base = { ...side(report(['main swing'])), suite: 'test/bot.js', testSha256: 'a'.repeat(64) }
  const candidate = { ...base, testSha256: 'b'.repeat(64) }
  const result = evaluate(candidate, base)
  assert.equal(result.exitCode, 0)
  assert.match(result.summary, /test\/bot\.js .*supplied test hashes differ/)
  assert.throws(() => evaluate({ ...candidate, suite: 'another/bot.js' }, base), /suite paths differ/)
  assert.throws(() => evaluate({ ...candidate, suite: '/private/bot.js' }), /relative/)
  assert.throws(() => evaluate(side(report(['suite /private/test.js']))), /Invalid Mocha/)
})
