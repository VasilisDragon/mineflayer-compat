'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { discover } = require('../lib/discover.cjs')

const opts = { version: '26.4' }
const link = n => 'https://github.com/PrismarineJS/mineflayer/pull/' + n
const pr = (number, title = '26.4', body = null) => ({
  number, title, body, state: 'open', html_url: link(number), pull_request: {}
})
const page = (items, extra) => JSON.stringify({ items, total_count: items.length, incomplete_results: false, ...extra })

test('searches public open PRs and retains exact description mentions even when titles differ', async () => {
  const items = [
    pr(10, 'Carry feature flags forward', 'Extends support through 26.4.'),
    pr(2, 'Fix data for 26.2+', 'Checked Java 26.4 as well.'),
    { ...pr(3, 'Support v26.4'), html_url: link(3).toLowerCase() },
    pr(4, '26.4.1'), pr(5, '26.4-rc1'), pr(6, 'Bedrock 26.4'), pr(7, 'Fix', '26.40'),
    pr(8, 'Support Java 26.4 and Bedrock 1.26.40'), pr(9, 'Java and Bedrock 26.4')
  ]
  let url
  const result = await discover(opts, async input => {
    url = new URL(input)
    return page(items)
  })
  assert.equal(url.origin + url.pathname, 'https://api.github.com/search/issues')
  assert.equal(url.searchParams.get('q'), result.query)
  for (const term of ['org:PrismarineJS', 'is:public', 'is:open', 'is:pr', 'in:title,body', '"26.4"', '"v26.4"']) {
    assert.ok(result.query.includes(term))
  }
  assert.equal(result.scanned, items.length)
  assert.deepEqual(result.links, [link(2), link(3), link(8), link(9), link(10)])
  assert.deepEqual(await discover(opts, () => page(items.toReversed())), result)
})

test('checks every page before returning candidates or rejecting a changing search', async () => {
  const first = Array.from({ length: 100 }, (_, i) => pr(i + 1, '1.21.40'))
  const read = last => discover({ version: '1.21.4' }, url => {
    const pageNumber = new URL(url).searchParams.get('page')
    return page(pageNumber === '1' ? first : [last], { total_count: 101 })
  })
  const result = await read(pr(101, '1.21.4'))
  assert.equal(result.pages, 2)
  assert.deepEqual(result.links, [link(101)])
  await assert.rejects(read(first[0]), /Inconsistent/)
  await assert.rejects(discover(opts, () => page(first, { total_count: 301 })), /exceeds/)
  const matches = first.slice(0, 40).map(p => pr(p.number))
  assert.equal((await discover(opts, () => page(matches))).links.length, 40)
  await assert.rejects(discover(opts, () => page([...matches, pr(41)])), /41 PRs matched.*limit of 40/)
})

test('missing, incomplete or invalid evidence never becomes a partial selection', async () => {
  const search = (items, extra) => discover(opts, () => page(items, extra))
  await assert.rejects(search([]), /No open/)
  await assert.rejects(search([pr(1, '26.4.1')]), /No open/)
  await assert.rejects(search([pr(1)], { incomplete_results: true }), /Incomplete/)
  await assert.rejects(search([pr(1)], { total_count: 2 }), /Incomplete/)
  await assert.rejects(search([pr(1), { ...pr(2), state: 'closed' }]), /open PR/)
  await assert.rejects(search([pr(1), { ...pr(2), pull_request: null }]), /open PR/)
  await assert.rejects(search([pr(1), { ...pr(2), html_url: link(2).replace('PrismarineJS', 'Other') }]), /PrismarineJS/)
  await assert.rejects(discover(opts, () => { throw Error('private diagnostic') }), /GitHub PR search failed/)
  await assert.rejects(discover({ version: '26.4 OR is:closed' }), /Unsupported/)
  await assert.rejects(discover({ ...opts, via: 'other' }), /--via gh/)
})
