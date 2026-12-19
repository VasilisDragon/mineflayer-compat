'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const minecraftData = require('minecraft-data')
const { checkSwing, demoSwing } = require('../lib/swing.cjs')

const source = readFileSync(require.resolve('mineflayer/lib/plugins/entities.js'), 'utf8')
const protocol = minecraftData('26.1').protocol
const listener = /^ {2}bot\._client\.on\('animation',[\s\S]*?^ {2}\}\)$/m

for (const version of ['1.21.4', '1.21.8', '1.21.11', '26.1']) {
  test(`${version} action 3 emits entityEat and the corrected event table emits entitySwingArm without a payload`, () => {
    const { protocol } = minecraftData(version)
    const original = checkSwing({ version, protocol, source })
    assert.deepEqual(original.map(c => c.status), ['pass', 'pass', 'fail'])
    assert.match(original[0].detail, /[Ii]nterpreted and compiled/)
    assert.match(original[0].detail, version === '1.21.4' ? /0x03 animation/ : /0x02 animation/)
    assert.match(original[1].detail, /Action 0 → entitySwingArm\(entity\)/)
    assert.match(original[2].detail, /Action 3 → entityEat\(entity\), expected entitySwingArm\(entity\)/)

    const changed = source.replace("3: 'entityEat'", "3: 'entitySwingArm'")
    const corrected = checkSwing({ version, protocol, source: changed })
    assert.deepEqual(corrected.map(c => c.status), ['pass', 'pass', 'pass'])
    assert.match(corrected[2].detail, /Action 3 → entitySwingArm\(entity\)/)
  })
}

test('the gated listener consults the selected data for off-hand support', () => {
  const gated = source.replace('const eventName = animationEvents', "const eventName = packet.animation === 3 && !bot.supportFeature('doesntHaveOffHandSlot') ? 'entitySwingArm' : animationEvents")
  const check = supportFeature => checkSwing({ version: '26.1', protocol, source: gated, supportFeature })
  assert.equal(check(minecraftData('26.1').supportFeature)[2].status, 'pass')
  assert.match(check(minecraftData('1.8.8').supportFeature)[2].detail, /entityEat/)
})

test('a per-bot animation table requires the reviewed override as well as the defaults', () => {
  const defaults = source.replace('const animationEvents', 'const defaultAnimationEvents')
    .replace("3: 'entityEat'", "3: 'entitySwingArm'")
  const override = `  const animationEvents = bot.supportFeature('doesntHaveOffHandSlot')
    ? { ...defaultAnimationEvents, 3: 'entityEat' }
    : defaultAnimationEvents`
  const check = src => checkSwing({ version: '26.1', protocol, source: src, supportFeature: minecraftData('26.1').supportFeature })
  const perBot = defaults.replace(listener, override + '\n$&')
  assert.equal(check(defaults)[0].status, 'error')
  assert.equal(check(perBot)[2].status, 'pass')
  assert.equal(check(perBot.replace("'entityEat'", "'entityWake'"))[0].status, 'error')
  assert.equal(check(perBot.replace(override, '/*\n$&\n*/'))[0].status, 'error')
  assert.equal(check(source.replace(listener, override + '\n$&'))[0].status, 'error')
})

test('the 1.21.4 packet ID cannot be substituted with a newer route using the same body', () => {
  const [mismatch] = checkSwing({ version: '1.21.4', protocol: minecraftData('1.21.8').protocol, source })
  assert.equal(mismatch.status, 'error')
  assert.match(mismatch.detail, /0x03 animation route/)
})

test('26.4 numeric and mapped hands round-trip but only the original mapped main hand is misreported', () => {
  const [pin, mapped, patched] = demoSwing()
  assert.deepEqual(pin.checks.map(c => c.status), ['pass', 'pass', 'pass'])
  assert.match(pin.checks[1].detail, /Hand 0 → entitySwingArm with main_hand/)
  assert.deepEqual(mapped.checks.map(c => c.status), ['pass', 'fail', 'pass'])
  assert.match(mapped.checks[1].detail, /Hand main_hand → entitySwingArm with off_hand/)
  assert.deepEqual(patched.checks.map(c => c.status), ['pass', 'pass', 'pass'])
  assert.match(patched.checks[1].detail, /Hand main_hand → entitySwingArm with main_hand/)
  assert.match(patched.checks[2].detail, /Hand off_hand → entitySwingArm with off_hand/)
})

test('a corrected table cannot establish a fix from inert, unsupported or invalid source', () => {
  const check = source => checkSwing({ version: '26.1', protocol, source })
  const corrected = source.replace("3: 'entityEat'", "3: 'entitySwingArm'")
  const table = /^const animationEvents = \{[\s\S]*?^\}/m
  for (const edited of [
    '', corrected.replace(listener, ''), corrected.replace(listener, '$&\n$&'),
    corrected.replace(listener, '/*\n$&\n*/'), corrected.replace(table, '/*\n$&\n*/'),
    corrected.replace(listener, 'const unused = `\n$&\n`'),
    corrected.replace(listener, 'if (false) {\n$&\n}'),
    corrected.replace('module.exports = inject', '// $&'),
    corrected.replace('if (eventName)', 'if (false)'),
    source.replace('entityEat', 'entityWake')
  ]) {
    const results = check(edited)
    assert.deepEqual(results.map(c => c.status), ['error'])
    assert.match(results[0].detail, /reviewed/)
  }
  const [invalid] = check(corrected + '\nconst =')
  assert.equal(invalid.status, 'error')
  assert.match(invalid.detail, /Invalid JavaScript in entities.js/)
})

test('unrelated plugin code is never executed and commented duplicates are ignored', () => {
  const unrelated = "throw new Error('plugin should not run')\n" + source.replace(listener, '/*\n$&\n*/\n$&')
  const check = source => checkSwing({ version: '26.1', protocol, source })
  assert.deepEqual(check(unrelated.replace(/\r?\n/g, '\r\n')), check(source))
})

test('unreviewed packet definitions and ambiguous routes are rejected before decoding', () => {
  for (const modify of [
    types => { types.packet_animation[1][1].type = 'varint' },
    types => { types.packet[1][0].type[1].mappings['0xff'] = 'animation' },
    types => { delete types.packet[1][1].type[1].fields.animation }
  ]) {
    const changed = structuredClone(protocol)
    modify(changed.play.toClient.types)
    const [result] = checkSwing({ version: '26.1', protocol: changed, source })
    assert.equal(result.status, 'error')
    assert.match(result.detail, /unreviewed/)
  }
})
