'use strict'

const { spawn } = require('node:child_process')
const { hash } = require('node:crypto')
const { once } = require('node:events')
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { createServer } = require('node:net')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { createInterface } = require('node:readline')
const { Worker } = require('node:worker_threads')
const { liveVersions } = require('./versions.cjs')

const liveSuite = ({ speedOnly, version }) => speedOnly ? 'vanilla-speed-v1' : version === '26.4' ? 'vanilla-v5' : 'vanilla-v4'

async function unusedPort () {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const { port } = socket.address()
  await new Promise(resolve => socket.close(resolve))
  return port
}

function readInput (flag, path, encoding) {
  try {
    return readFileSync(path, encoding)
  } catch (err) {
    throw Error('Cannot read ' + flag + ' (' + err.code + ')')
  }
}

async function live ({ version, mineflayer, serverJar, eulaFile, java = 'java', minecraftData, speedOnly = false }) {
  const profile = liveVersions.get(version)
  if (!profile) throw new Error('No verified server for ' + version)
  const eula = readInput('--eula-file', eulaFile, 'utf8')
  const settings = eula.split(/\r?\n/).map(s => s.trim()).filter(s => s && !/^[#!]/.test(s))
  if (settings.length !== 1 || !/^eula\s*=\s*true$/.test(settings[0])) {
    throw new Error('Provide an existing accepted EULA file.')
  }
  const jar = readInput('--server-jar', serverJar)
  const digest = hash('sha1', jar)
  if (digest !== profile.sha1) throw new Error('Expected official vanilla ' + version + ' server SHA-1 ' + profile.sha1)
  const sources = { 'Vanilla server SHA-1': digest }
  const checks = []
  const port = await unusedPort()
  const cwd = mkdtempSync(join(tmpdir(), 'mineflayer-compat-'))
  const { promise, resolve: done, reject } = Promise.withResolvers()
  const interrupt = () => reject(new Error('Live run interrupted'))
  const timer = setTimeout(() => reject(new Error('Live run exceeded 120 seconds')), 120000)
  process.once('SIGINT', interrupt)
  process.once('SIGTERM', interrupt)
  let worker, server, closed
  try {
    writeFileSync(join(cwd, 'server.jar'), jar)
    writeFileSync(join(cwd, 'eula.txt'), eula)
    writeFileSync(join(cwd, 'hosts'), '127.0.0.1 localhost\n::1 localhost\n')
    writeFileSync(join(cwd, 'server.properties'), [
      'server-ip=127.0.0.1', 'server-port=' + port, 'online-mode=false', 'enforce-secure-profile=false',
      'enable-rcon=false', 'enable-query=false', 'white-list=false', 'max-players=2', 'level-type=minecraft:flat',
      'level-seed=42', 'generate-structures=false', 'difficulty=peaceful', 'view-distance=3', 'simulation-distance=3'
    ].join('\n') + '\n')
    // Keep module resolution, caches and exceptions from the tested stack isolated.
    worker = new Worker(join(__dirname, 'live-clients.cjs'), {
      workerData: { version, mineflayer, minecraftData, speedOnly }, stdout: true
    })
    worker.stdout.resume()
    worker.on('error', err => {
      const origin = err.stack?.match(/[\\/]lib[\\/]plugins[\\/]([\w.-]+\.js:\d+:\d+)/)
      reject(origin ? Error(origin[1] + ' — ' + err.message) : err)
    })
    worker.on('exit', code => reject(new Error('Client worker exited with code ' + code)))
    worker.on('message', msg => {
      if (msg.error) reject(new Error(msg.error))
      if (msg.sources) Object.assign(sources, msg.sources)
      if (msg.check) checks.push(msg.check)
      if (msg.command) server.stdin.write(msg.command + '\n')
      if (msg.done) done()
    })
    server = spawn(/[\\/]/.test(java) ? resolve(java) : java, [
      '-Xms384M', '-Xmx1500M', '-XX:ActiveProcessorCount=4', '-Djava.net.preferIPv4Stack=true',
      '-Djdk.net.hosts.file=' + join(cwd, 'hosts'), '-Duser.home=' + cwd, '-Duser.language=en', '-Duser.country=US',
      '-jar', 'server.jar', 'nogui'
    ], { cwd, windowsHide: true })
    closed = new Promise(resolve => server.once('close', resolve))
    server.on('error', reject)
    server.stdin.on('error', reject)
    server.on('exit', code => reject(new Error('Vanilla exited with code ' + code + '. Use Java ' + profile.java + '.')))
    server.stderr.resume()
    createInterface({ input: server.stdout }).on('line', line => {
      if (/Done \(.+\)!/.test(line)) worker.postMessage(port)
      const response = line.match(/CompatActor has the following entity data: (\[.*\])/)
      if (response) worker.postMessage(response[1])
      const speed = line.match(/value of attribute Speed for entity CompatActor is ([\d.e+-]+)$/i)
      if (speed) worker.postMessage(Number(speed[1]))
    })
    await promise
  } catch (error) {
    if (!sources.Mineflayer) throw error
    checks.push({ name: checks.length ? 'Live session' : 'Live setup', status: 'error', detail: error.message })
  } finally {
    clearTimeout(timer)
    if (worker) await worker.terminate()
    if (server) {
      if (server.stdin.writable) server.stdin.end('stop\n')
      const stop = setTimeout(() => server.kill(), 10000)
      await closed
      clearTimeout(stop)
    }
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', interrupt)
    rmSync(cwd, { recursive: true, force: true, maxRetries: 5 })
  }
  return { version, mode: 'live', suite: liveSuite({ speedOnly, version }), sources, rows: [{ name: 'Local vanilla', checks }] }
}

module.exports = { live, liveSuite }
