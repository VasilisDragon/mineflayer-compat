'use strict'

// Offline demo only. Apply one known edit to the job's copy of Mineflayer 4.39.1.
const { hash } = require('node:crypto')
const { readFileSync, writeFileSync } = require('node:fs')

const task = JSON.parse(readFileSync('task.json', 'utf8'))
const versions = ['1.21.4', '1.21.8', '1.21.11', '26.1']
if (task.schemaVersion !== 1 || task.id !== 'check.failure.off-hand' ||
    task.mode !== 'check' || task.kind !== 'failure' || task.check !== 'Off hand' ||
    !task.observations?.length || !task.observations.every(o => versions.includes(o.version) && o.candidate?.status === 'fail')) {
  throw Error('Expected the offline off-hand failure from demo.json')
}

const bot = JSON.parse(readFileSync('work/bot/package.json', 'utf8'))
const file = 'work/bot/lib/plugins/entities.js'
const source = readFileSync(file, 'utf8')
if (bot.name !== 'mineflayer' || bot.version !== '4.39.1' ||
    hash('sha256', source) !== '82b5a382c615ba3e5d1584de022c0090fc4d34bbe37b8fc9b1f3411ca5972f3b') {
  throw Error('Expected the original entities.js from mineflayer@4.39.1')
}

const before = 'const eventName = animationEvents[packet.animation]'
const after = "const eventName = packet.animation === 3 && !bot.supportFeature('doesntHaveOffHandSlot') ? 'entitySwingArm' : animationEvents[packet.animation]"
writeFileSync(file, source.replace(before, after))
