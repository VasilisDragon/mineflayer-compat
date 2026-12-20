'use strict'

const { gzipSync } = require('node:zlib')
const { finishReport, clean, escapeMarkdown } = require('./report.cjs')
const { styles, esc, htmlCredit } = require('./review-html.cjs')

const verdicts = {
  clean: ['All candidate checks passed', 'good'],
  existing_failures: ['Existing failures remain', 'warn'],
  awaiting_changes: ['Awaiting changes', 'warn'],
  verified: ['Changes verified', 'good'],
  rejected: ['Changes rejected', 'bad'],
  incomplete: ['Verification incomplete', 'warn']
}
const labels = {
  regression: 'Regression',
  newPass: 'New pass',
  newFailure: 'New failure',
  failure: 'Failed',
  existing: 'Still failing',
  fixed: 'Fixed',
  incomplete: 'Incomplete'
}

function stages ({ initial, proposals }) {
  const combined = proposals.find(p => p.id === 'combined')
  const individual = proposals.filter(p => p !== combined)
  const verified = individual.filter(p => p.status === 'verified').length
  const rows = [initial, ...proposals.map(p => p.review)].flatMap(review => review?.results ?? [])
  const scopes = Object.values(Object.groupBy(rows, r => r.scope)).map(group => {
    const versions = new Set(group.map(r => r.version).filter(v => v !== 'unknown'))
    return (versions.size ? 'Java ' + [...versions].join(', ') + ' · ' : '') + group[0].scope
  })
  return {
    scopes,
    runs: [
      ...(initial ? [{ title: initial.results.some(r => r.base) ? 'Initial comparison' : 'Initial run', review: initial }] : []),
      ...(combined ? [{ title: 'Combined changes', ...combined }] : []),
      ...individual.map((p, i) => ({
        heading: i === 0 ? `Individual changes · ${verified}/${individual.length} verified` : '',
        title: p.targets.join(' · ') || p.id,
        ...p
      }))
    ]
  }
}

function where (r) {
  const live = r.suite === 'vanilla-v5' ? 'Vanilla + synthetic split' : 'Vanilla'
  const mode = r.mode === 'live' ? live : r.mode === 'check' ? 'Synthetic' : 'Input'
  return [r.case, r.version, mode].join(' · ')
}

function progress (review, initial) {
  if (!review) return { summary: '', checks: [], remaining: '' }
  const rows = review.results.flatMap(r => r.checks.map(c => ({ ...c, where: where(r) })))
  const passed = (checks, side) => checks.filter(c => c[side]?.status === 'pass').length + '/' + checks.length
  const score = rows.length && rows.every(c => c.base) ? passed(rows, 'base') + ' → ' : ''
  const cases = review.results.length > 1 ? review.results.length + ' cases · ' : ''
  // Replays can include additional guard cases. Keep the original selection
  // comparable even when the full matrix has a much larger denominator.
  let focus = ''
  if (initial && review.exitCode !== 2 && review.results.length > initial.results.length) {
    const selected = new Set(initial.results.map(where))
    const checks = rows.filter(c => selected.has(c.where))
    if (checks.length && checks.every(c => c.base && c.candidate)) {
      const name = selected.size === 1 ? where(initial.results[0]) : 'Initial cases'
      focus = name + ' · ' + passed(checks, 'base') + ' → ' + passed(checks, 'candidate') + ' passed'
    }
  }
  const failed = rows.filter(c => c.candidate?.status === 'fail')
  const existing = failed.every(c => c.change === 'existing')
  const names = Object.entries(Object.groupBy(failed, c => c.name)).map(([name, group]) =>
    group.length === 1 ? name : name + ' × ' + group.length)
  return {
    summary: cases + score + review.summary,
    focus,
    checks: rows.filter(c => Object.hasOwn(labels, c.change)),
    existing,
    remaining: failed.length ? (existing ? 'Still failing · ' : 'Failing · ') + names.join(', ') : ''
  }
}

function renderLoopSummary (result, format = 'markdown') {
  const md = format === 'markdown'
  const escape = md ? escapeMarkdown : s => s
  const { scopes, runs } = stages(result)
  const lines = [(md ? '## ' : '') + verdicts[result.status][0], '', escape(clean(result.reason)), '', scopes.map(escape).join('\n\n')]
  for (const run of runs) {
    const { summary, focus, remaining } = progress(run.review, result.initial)
    if (run.heading) lines.push('', (md ? '### ' : '') + run.heading)
    const status = run.status ? ' · ' + run.status.replaceAll('_', ' ') : ''
    lines.push('', '- ' + escape(run.title) + status + (summary ? ' · ' + escape(summary) : ''))
    if (focus) lines.push('  - ' + escape(focus))
    if (run.status === 'awaiting_changes') lines.push('  - ' + escape(run.id))
    if (run.reason) lines.push('  - ' + escape(clean(run.reason)))
    if (remaining) lines.push('  - ' + escape(remaining))
    if (run.files?.length) lines.push('  - ' + run.files.map(file => escape(clean(file))).join(', '))
  }
  return finishReport(lines, format, result)
}

function evidence (side) {
  return side ? '<strong>' + esc(side.status) + '</strong> ' + esc(clean(side.detail)) : '—'
}

function changedChecks (checks) {
  if (!checks.length) return ''
  const rows = checks.map(c => `<tr>
    <th scope="row"><small>${esc(c.where)}</small><br>${esc(c.name)}<br>
      <span class="badge ${['fixed', 'newPass'].includes(c.change) ? 'good' : ['existing', 'incomplete'].includes(c.change) ? 'warn' : 'bad'}">${labels[c.change]}</span></th>
    <td>${evidence(c.base)}</td><td>${evidence(c.candidate)}</td>
  </tr>`)
  return `<details${checks.some(c => c.change === 'incomplete') ? ' open' : ''}><summary>Changed and failing checks (${rows.length})</summary>
    <table><thead><tr><th>Check</th><th>Before</th><th>After</th></tr></thead><tbody>${rows.join('')}</tbody></table>
  </details>`
}

function diff ({ patch, id, title }) {
  // Registry updates can contain very long lines. Bound both dimensions of
  // the preview and inflate the full patch only when a download is requested.
  const preview = patch.slice(0, 16000).split('\n').slice(0, 160).join('\n')
  const lines = preview.split(/\r?\n/).map(line => {
    const tone = { '+': 'add', '-': 'remove', '@': 'hunk' }[line[0]] ?? ''
    return '<span class="' + tone + '">' + esc(line) + '</span>'
  })
  return `<div class="row patch">
    <details><summary>${preview === patch ? 'View diff' : 'Preview diff (truncated)'}</summary><pre tabindex="0">${lines.join('\n')}</pre></details>
    <button aria-label="Download full patch for ${esc(title)}" data-file="${esc(id)}.patch" data-patch="${gzipSync(patch).toString('base64')}">Download full patch ↓</button>
  </div>`
}

function card (run, initial) {
  const { summary, focus, checks, existing, remaining } = progress(run.review, initial)
  return `${run.heading ? '<h2>' + esc(run.heading) + '</h2>' : ''}
  <article>
    <div class="row"><h3>${esc(run.title)}</h3>
      ${run.status ? `<span class="badge ${verdicts[run.status][1]}">${esc(run.status.replaceAll('_', ' '))}</span>` : ''}
    </div>
    ${focus ? '<p class="score">' + esc(focus) + '</p>' : ''}
    ${summary ? `<p class="${focus ? '' : 'score'}">${esc(summary)}</p>` : ''}
    ${run.status === 'awaiting_changes' ? '<small>' + esc(run.id) + '</small>' : ''}
    ${run.reason ? '<p>' + esc(clean(run.reason)) + '</p>' : ''}
    ${remaining ? `<p class="${existing ? 'warn' : 'bad'}">${esc(remaining)}</p>` : ''}
    ${changedChecks(checks)}
    ${run.files?.length ? '<p>' + run.files.map(file => '<code>' + esc(clean(file)) + '</code>').join(' · ') + '</p>' : ''}
    ${run.patch ? diff(run) : ''}
  </article>`
}

function renderLoopHtml (result) {
  const [title, tone] = verdicts[result.status]
  const { scopes, runs } = stages(result)
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${title} · Mineflayer compatibility</title>
<style>${styles}
.score{color:var(--ink);font-weight:600;font-variant-numeric:tabular-nums}
.patch{align-items:baseline;border-top:1px solid var(--border);margin-top:12px;padding-top:4px}
.patch details{flex:1 1 56%;min-width:0}
.patch details[open]{flex-basis:100%}
pre{font:13px/1.55 var(--mono);background:#f4f7f4;max-height:380px;overflow:auto;white-space:pre-wrap;padding:12px;margin:4px 0}
.add{color:#00533e;background:#d5f6e4}.remove{color:#8b2816;background:#ffe0dc}.hunk{color:#115c96}
@media(max-width:650px){td:before{content:"Before · "}td:last-child:before{content:"After · "}}
</style>
</head>
<body>
<header><div class="wrap row brand">${htmlCredit(result)}</div></header>
<main class="wrap">
  <div class="label">Change verification · Exit ${esc(result.exitCode)}</div>
  <h1 class="${tone}">${title}</h1>
  <p class="lede">${esc(clean(result.reason))}</p>
  ${scopes.map(scope => '<p>' + esc(scope) + '</p>').join('')}
  ${runs.map(run => card(run, result.initial)).join('')}
</main>
<script>
for (const button of document.querySelectorAll('[data-patch]')) {
  button.addEventListener('click', async () => {
    const packed = atob(button.dataset.patch)
    const bytes = new Uint8Array(packed.length)
    for (let i = 0; i < packed.length; i++) bytes[i] = packed.charCodeAt(i)
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
    const link = document.createElement('a')
    link.download = button.dataset.file
    link.href = URL.createObjectURL(await new Response(stream).blob())
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  })
}
</script>
</body>
</html>`
}

module.exports = { renderLoopHtml, renderLoopSummary }
