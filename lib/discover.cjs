'use strict'

const { references, target, maxLinks } = require('./classify.cjs')
const { download, viaGitHubCLI } = require('./pr-sources.cjs')
const { versions } = require('./versions.cjs')

const pageSize = 100
const maxPages = 3

async function discover ({ version, via, allowEmpty = false }, request = via === 'gh' ? viaGitHubCLI : download) {
  if (!versions.has(version)) throw Error('Unsupported Java version.')
  if (via !== undefined && via !== 'gh') throw Error('Use --via gh for GitHub CLI reads.')

  // GitHub tokenizes dotted releases. Search both spellings and recheck the
  // title and description independently, leaving selection to the classifier.
  const query = `org:PrismarineJS is:open is:pr is:public in:title,body ("${version}" OR "v${version}")`
  const seen = new Set()
  const hits = []
  let total
  let pages = 0
  do {
    const params = new URLSearchParams({ q: query, advanced_search: true, sort: 'created', order: 'asc', per_page: pageSize, page: ++pages })
    let page
    try {
      page = JSON.parse(await request('https://api.github.com/search/issues?' + params))
    } catch (err) {
      if (/^GitHub returned HTTP \d+$/.test(err?.message)) throw err
      throw Error('GitHub PR search failed. Check access or supply PR links.')
    }
    total ??= page?.total_count
    if (!Number.isSafeInteger(total) || total < 0 || page?.total_count !== total ||
        page.incomplete_results !== false || !Array.isArray(page.items) ||
        page.items.length !== Math.min(pageSize, total - seen.size)) {
      throw Error('Incomplete or changing GitHub PR search. Retry or supply PR links.')
    }
    if (total > pageSize * maxPages) throw Error('GitHub PR search exceeds ' + pageSize * maxPages + ' results. Supply PR links.')
    for (const item of page.items) {
      if (item?.state !== 'open' || !item.pull_request || typeof item.title !== 'string' || !item.title.trim() ||
          (item.body !== null && typeof item.body !== 'string')) throw Error('Expected complete open PR search results.')
      const [{ repo, number }] = references([item.html_url])
      const id = repo + '#' + number
      if (item.number !== number || seen.has(id)) throw Error('Inconsistent GitHub PR search. Retry or supply PR links.')
      seen.add(id)
      if ([item.title, item.body ?? ''].some(text => ['title', 'ambiguous'].includes(target(text, version)))) hits.push(item.html_url)
    }
  } while (seen.size < total)

  const search = {
    query,
    scanned: seen.size,
    matched: hits.length,
    limit: maxLinks,
    pages,
    warnings: ['Search covers indexed PR titles and descriptions only. Changes without an explicit release mention can be missed.']
  }
  if (!hits.length && allowEmpty) return { ...search, links: [] }
  if (!hits.length || hits.length > maxLinks) {
    const message = hits.length
      ? `${hits.length} PRs matched Java ${version} out of ${seen.size} search hits, exceeding the limit of ${maxLinks}.`
      : 'No open public PrismarineJS PRs found for Java ' + version + '.'
    throw Object.assign(Error(message), { search })
  }
  search.links = references(hits).map(({ repo, number }) => `https://github.com/PrismarineJS/${repo}/pull/${number}`)
  return search
}

module.exports = { discover }
