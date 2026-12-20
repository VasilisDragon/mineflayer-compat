'use strict'

const { releaseUrl, toolLink } = require('./report.cjs')

const verdicts = {
  clean: ['All candidate checks passed', 'good'],
  existing_failures: ['Existing failures remain', 'warn'],
  attention: ['Failures need review', 'bad'],
  incomplete: ['Review incomplete', 'warn']
}
const changes = {
  pass: 'Passed',
  regression: 'Regression',
  fixed: 'Fixed',
  existing: 'Existing failure',
  newPass: 'New pass',
  newFailure: 'New failure',
  failure: 'Failure without a baseline',
  incomplete: 'Incomplete'
}
const modes = { live: 'Saved vanilla run', check: 'Synthetic checks', input: 'Input validation' }

function esc (value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}

function htmlCredit (report) {
  const link = `<a href="${esc(releaseUrl)}">${esc(report.toolName)} v${esc(report.toolVersion)}</a>`
  return '<span>' + esc(report.creditMarkdown).replace(esc(toolLink), link) + '</span>'
}

function badge (change, count) {
  const tone = ['pass', 'fixed', 'newPass'].includes(change) ? 'good' : ['existing', 'incomplete'].includes(change) ? 'warn' : 'bad'
  return `<span class="badge ${tone}">${count ? count + ' × ' : ''}${esc(changes[change])}</span>`
}

function evidence (side) {
  if (!side) return '—'
  return `<strong>${esc(side.status)}</strong> ${esc(side.detail)}`
}

function observation (item) {
  return `<div class="observation">
    <b>${esc(item.case)} · ${esc(item.version)}</b>
    <p>${esc(item.scope)}</p>
    ${item.base ? `<p>Base · ${evidence(item.base)}</p>` : ''}
    <p>Candidate · ${evidence(item.candidate)}</p>
    ${item.blocked?.length ? `<p>Blocked · ${item.blocked.map(esc).join(', ')}</p>` : ''}
    ${item.changedInputs.length ? `<p>Changed inputs · ${esc(item.changedInputs.join(', '))}</p>` : ''}
  </div>`
}

function taskCard (task, index) {
  const versions = new Set(task.observations.map(item => item.version))
  const evidenceType = task.check === 'Split-stack components' ? modes.check : modes[task.mode]
  return `<li>
    <div class="row">${badge(task.kind)} <small>${esc(evidenceType)} · ${esc([...versions].join(', '))}</small></div>
    <h3>${index + 1}. ${esc(task.check)}</h3>
    ${task.kind !== 'incomplete' && task.observations[0]?.candidate?.detail ? `<p class="finding">${esc(task.observations[0].candidate.detail)}${task.observations.length > 1 ? ' · ' + esc(task.observations[0].version) : ''}</p>` : ''}
    <p>${esc(task.next)}</p>
    ${task.inspect.length ? `<p><b>Inspect</b> · ${task.inspect.map(file => `<code>${esc(file)}</code>`).join(' · ')}</p>` : ''}
    <p><b>Verify</b> · ${esc(task.verify)}</p>
    <div class="row">
      <details${task.kind === 'incomplete' ? ' open' : ''}><summary>Observations (${task.observations.length})</summary>${task.observations.map(observation).join('')}</details>
      <button data-task="${index}">Download task ${index + 1} ↓</button>
    </div>
  </li>`
}

function inputs (result) {
  const base = result.base?.sources
  const candidate = result.candidate?.sources
  const names = Object.keys({ ...base, ...candidate })
  if (!names.length) return ''
  const value = (source, name) => source && Object.hasOwn(source, name) ? esc(source[name]) : '—'
  const rows = names.map(name => `<tr><th scope="row">${esc(name)}</th><td>${value(base, name)}</td><td>${value(candidate, name)}</td></tr>`)
  const refs = Object.entries(result.suppliedRevisions ?? {}).map(([side, list]) =>
    `<p><b>${esc(side)}</b> · ${list.map(ref => '<code>' + esc(ref) + '</code>').join(' · ')}</p>`).join('')
  return `<details><summary>Recorded inputs</summary>${table('Source', rows)}${refs ? '<h3>Revisions supplied in the matrix</h3>' + refs : ''}</details>`
}

function table (label, rows) {
  return `<table><thead><tr><th>${label}</th><th>Base</th><th>Candidate</th></tr></thead><tbody>${rows.join('')}</tbody></table>`
}

function caseCard (result, sharedScope) {
  const counts = Object.groupBy(result.checks, check => check.change)
  const tags = Object.keys(changes).filter(key => counts[key]).map(key => badge(key, counts[key].length))
  const highlights = result.checks.filter(c => c.change === 'existing' || c.change === 'fixed')
  const packages = result.installedPackages?.map(p =>
    `<tr><th scope="row">${esc(p.name)}<br><small>${esc(p.role)}</small></th><td>${esc(p.base ?? (result.base ? 'unknown' : '—'))}</td><td>${esc(p.candidate ?? (result.candidate ? 'unknown' : '—'))}</td></tr>`)
  const rows = result.checks.map(check => `<tr>
    <th scope="row">${esc(check.name)}<br>${badge(check.change)}</th>
    <td>${evidence(check.base)}</td><td>${evidence(check.candidate)}</td>
  </tr>`)
  return `<article>
    <div class="row"><h3>${esc(result.case)} · ${esc(result.version)}</h3>
      <small>${esc(modes[result.mode])}${result.suite ? ' · ' + esc(result.suite) : ''}</small>
    </div>
    ${sharedScope ? '' : `<p>${esc(result.scope)}</p>`}
    <div class="row">${tags.join('')}</div>
    ${packages ? table('Installed package', packages) : ''}
    ${highlights.map(c => `<p><b>${changes[c.change]}</b> · ${esc(c.name)}${c.detailChanged ? `<br>Detail changed · ${esc(c.base.detail)} → ${esc(c.candidate.detail)}` : ''}</p>`).join('')}
    <details><summary>Check details (${rows.length})</summary>${table('Check', rows)}</details>
    ${inputs(result)}
  </article>`
}

const styles = `
:root{--ink:#102b31;--muted:#4a6169;--border:#d2dedb;--green:#006d50;--mono:Consolas,Menlo,monospace}
*{box-sizing:border-box}
body{margin:0;color:var(--ink);background:#f4f7f4;font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;overflow-wrap:anywhere}
.wrap{max-width:1080px;width:92%;margin:auto}
header{background:#103135;color:#f6fff9}
.row{display:flex;align-items:center;gap:8px 12px;flex-wrap:wrap}
.brand{padding:19px 0;font:600 17px var(--mono);letter-spacing:-.4px}
.brand a{color:inherit;text-underline-offset:4px}
.brand svg{width:30px;height:30px}
main{padding:32px 0 60px}
small,code{font:13px/1.5 var(--mono);color:var(--muted)}
.label{color:var(--muted);font:600 12px/1.5 var(--mono);letter-spacing:1px;text-transform:uppercase}
button{margin-left:auto;color:var(--ink);background:white;border:1px solid #b5c8c3;border-radius:7px;cursor:pointer;padding:10px 12px;font:600 14px system-ui,sans-serif}
button:hover{background:#e4efe8}
button:focus-visible,summary:focus-visible{outline:3px solid #127cbb;outline-offset:3px}
h1,h2,h3,p,ol{margin:0}
h1{font-size:clamp(32px,4.25vw,50px);line-height:1.1;letter-spacing:-.045em;margin-top:10px}
h2{font-size:22px;letter-spacing:-.6px;margin:26px 0 10px}
h3{font-size:18px;letter-spacing:-.3px}
p{margin:8px 0;color:var(--muted)}
.lede{font-size:18px}
.finding{color:var(--ink);background:#f4f7f4;border-left:3px solid var(--border);padding:8px 12px;font:14px/1.5 var(--mono)}
ol{list-style:none;padding:0}
li,article{background:white;border:1px solid var(--border);border-radius:12px;padding:18px 22px;margin-top:12px}
li h3,li .row:last-child,article .row+.row,article p+.row{margin-top:12px}
li .row details{flex:1 1 60%;min-width:0}
li .row:last-child{align-items:baseline}
.badge{display:inline-block;font:600 12px var(--mono);border-radius:6px;padding:5px 10px}
.good{color:var(--green)}.badge.good{background:#e1f6eb}
.warn{color:#805109}.badge.warn{background:#fff1d5}
.bad{color:#a03722}.badge.bad{background:#fce9e1}
details{margin-top:8px}
summary{cursor:pointer;padding:7px 0;font-weight:600;font-size:15px}
summary:hover{color:var(--green)}
.observation{font-size:14px;margin:8px 0;border-left:3px solid var(--border);padding:0 12px}
.observation p{margin:4px 0}
table{width:100%;table-layout:fixed;border-collapse:collapse;font-size:14px}
th,td{text-align:left;border-bottom:1px solid #e1e9e7;padding:11px 12px;vertical-align:top}
thead{color:var(--muted);background:#eaf0ec}
td strong{font:600 12px var(--mono);text-transform:uppercase}
th .badge{margin-top:4px}
@media(max-width:650px){
  .brand{font-size:15px}
  main{padding-top:18px}li,article{padding:14px}
  .lede{font-size:16px}button{margin-left:0}
  table,tbody,tr,th,td{display:block}thead{display:none}
  tr{padding:10px 0;border-top:1px solid var(--border)}
  th,td{border:none;padding:3px 0}
  td:before{content:"Base · ";color:var(--muted)}td:last-child:before{content:"Candidate · "}
}`

function renderReviewHtml (review) {
  const [title, tone] = verdicts[review.verdict]
  const scopes = new Set(review.results.map(r => r.scope))
  const excluded = new Map(review.results.filter(r => r.excludedVersions?.length).map(r => [r.case, r.excludedVersions]))
  const raw = JSON.stringify(review).replaceAll('<', '\\u003c')
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${title} · Mineflayer compatibility</title>
<style>${styles}</style>
</head>
<body>
<header><div class="wrap row brand"><svg viewBox="0 0 32 32" aria-hidden="true"><path fill="#95e1bf" d="M0 0h14v14H0zM18 18h14v14H18z"/><path fill="#4ab092" d="M18 0h14v14H18zM0 18h14v14H0z"/><path d="m4 15 8 8L28 7" fill="none" stroke="#102f32" stroke-width="4"/></svg>${htmlCredit(review)}</div></header>
<main class="wrap">
  <div class="row">
    <span class="label">Compatibility review · Exit ${esc(review.exitCode)}</span>
    <button>Download report JSON ↓</button>
  </div>
  <h1 class="${tone}">${title}</h1>
  <p class="lede">${esc(review.summary)}</p>
  ${scopes.size === 1 ? `<p>${esc(review.results[0].scope)}</p>` : ''}
  ${excluded.size ? `<details><summary>Versions outside this matrix</summary>${[...excluded].map(([name, versions]) => `<p><b>${esc(name)}</b> · ${esc(versions.join(', '))}</p>`).join('')}</details>` : ''}
  <h2>Review tasks (${review.tasks.length})</h2>
  ${review.tasks.length
    ? `<p>Download a task as JSON to give your agent its observations, next step and verification instructions.</p>
       <ol>${review.tasks.map(taskCard).join('')}</ol>`
    : `<p>${review.verdict === 'existing_failures' ? 'Existing failures are listed in the evidence below.' : 'No follow-up tasks.'}</p>`}
  <h2>Evidence (${review.results.length})</h2>
  ${review.results.map(r => caseCard(r, scopes.size === 1)).join('')}
</main>
<script type="application/json" id="data">${raw}</script>
<script>
const review = JSON.parse(document.getElementById('data').textContent)
for (const button of document.querySelectorAll('button')) {
  button.addEventListener('click', () => {
    const index = button.dataset.task
    const data = index === undefined ? review : review.tasks[index]
    const file = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const link = document.createElement('a')
    link.download = index === undefined ? 'review.json' : 'task-' + (Number(index) + 1) + '.json'
    link.href = URL.createObjectURL(file)
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  })
}
</script>
</body>
</html>`
}

module.exports = { renderReviewHtml, styles, esc, htmlCredit }
