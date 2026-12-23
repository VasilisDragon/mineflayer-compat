'use strict'

const { createHash } = require('node:crypto')
const { toolCredit, finishReport } = require('./report.cjs')

function id (value) {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9.-]{0,95}$/.test(value)) {
    throw Error('Use short lowercase IDs with letters, numbers, dots and hyphens.')
  }
  return value
}

function required (value, field) {
  if (typeof value !== 'string' || !value.trim()) throw Error('Missing ' + field + '.')
}

function index (rows, fields) {
  if (!Array.isArray(rows)) throw Error('Expected an array of evaluation records.')
  const entries = new Map()
  for (const row of rows) {
    const key = id(row?.id)
    if (entries.has(key)) throw Error('Duplicate record ' + key + '.')
    for (const field of fields) required(row[field], field + ' for ' + key)
    entries.set(key, row)
  }
  return entries
}

// The assessor, never a string match or the reviewer, identifies equivalent
// behavior and supplies the evidence. Bind that work to the exact review.
function evaluateReview (baseline, review, assessment) {
  const caseId = id(baseline?.caseId)
  if (caseId !== review?.caseId) throw Error('The review and baseline must name the same case.')
  required(baseline.scope, 'case scope')
  const reviewer = id(review.reviewer)
  const known = index(baseline.known, ['behavior'])
  const findings = index(review.findings, ['claim', 'evidence'])
  const inputId = createHash('sha256').update(JSON.stringify([baseline, review])).digest('hex')
  if (assessment !== undefined && assessment?.inputId !== inputId) throw Error('Decisions do not match this baseline and review.')
  const assessor = assessment ? id(assessment.assessor) : null
  if (assessor === reviewer) throw Error('Use a separate assessor.')
  const decisions = assessment ? index(assessment.decisions, ['evidence']) : new Map()
  const recovered = new Set()
  const discoveries = new Set()
  const refuted = []
  const unresolved = []
  let duplicates = 0
  for (const [key, row] of decisions) {
    if (!findings.has(key)) throw Error('Decision for unknown finding ' + key + '.')
    if (row.status === 'known' || row.status === 'new') {
      const issue = id(row.issue)
      if (known.has(issue) !== (row.status === 'known')) throw Error('Check the baseline classification of ' + issue + '.')
      const group = row.status === 'known' ? recovered : discoveries
      if (group.has(issue)) duplicates++
      group.add(issue)
    } else if (row.status === 'refuted' || row.status === 'unresolved') {
      if (row.issue !== undefined) throw Error('Only confirmed findings take an issue ID.')
      if (row.status === 'refuted') refuted.push(key)
    } else {
      throw Error('Unknown status for ' + key + '.')
    }
  }
  for (const key of findings.keys()) {
    if (!decisions.has(key) || decisions.get(key).status === 'unresolved') unresolved.push(key)
  }
  const exitCode = !assessment || unresolved.length ? 2 : 0
  return {
    ...toolCredit('review scoring from supplied decisions'),
    caseId, reviewer, assessor, inputId, exitCode,
    knownTotal: known.size,
    recovered: [...recovered],
    missed: exitCode === 2 ? null : [...known.keys()].filter(key => !recovered.has(key)),
    discoveries: [...discoveries],
    duplicates, refuted, unresolved
  }
}

function renderEvaluation (result, format) {
  if (format === 'json') return JSON.stringify(result, null, 2)
  const { caseId, reviewer, assessor, recovered, discoveries, knownTotal, duplicates, refuted, unresolved } = result
  const lines = [
    (format === 'markdown' ? '## ' : '') + (result.exitCode ? 'Provisional' : 'Scored') + ' · ' + caseId + ' · ' + reviewer,
    '',
    'Input ID ' + result.inputId,
    '',
    assessor ? 'Assessed by ' + assessor : 'Supply independent decisions for this input ID.',
    '',
    knownTotal ? '- ' + recovered.length + '/' + knownTotal + ' known issues recovered' + (result.exitCode ? ' so far' : '') : '- No known issues in this baseline',
    '- ' + discoveries.length + ' additional confirmed issues' + (discoveries.length ? ' · ' + discoveries.join(', ') : ''),
    '- ' + duplicates + ' duplicates · ' + refuted.length + ' refuted claims · ' + unresolved.length + ' unresolved',
    '',
    'Counts reflect supplied judgments. No behavior was tested by this command.'
  ]
  return finishReport(lines, format, result)
}

module.exports = { evaluateReview, renderEvaluation }
