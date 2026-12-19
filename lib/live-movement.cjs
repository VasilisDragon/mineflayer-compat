'use strict'

async function position (readEntity) {
  const raw = await readEntity('Pos')
  const fields = raw.trim().match(/^\[([^\]]+)\]$/)?.[1].split(',') ?? []
  const coords = fields.map(field => Number(field.trim().replace(/d$/i, '') || NaN))
  if (coords.length !== 3 || !coords.every(Number.isFinite)) throw Error('Invalid vanilla Pos readback')
  const [x, y, z] = coords
  return { x, y, z }
}

module.exports = async function movement ({ actor, observer, readEntity, check, delay }) {
  const tracked = observer.entities[actor.entity.id]
  const start = await position(readEntity)
  // Walk away from the other player on the flat world. Looking alone can
  // also trigger entityMoved, so require a horizontal displacement.
  const direction = start.z >= observer.entity.position.z ? 1 : -1
  await actor.look(direction === 1 ? Math.PI : 0, 0, true)
  let moved = false
  function observe (entity) {
    if (entity === tracked && direction * (entity.position.z - start.z) > 1) moved = true
  }
  observer.on('entityMoved', observe)
  try {
    actor.setControlState('forward', true)
    try {
      await actor.waitForTicks(10)
    } finally {
      actor.setControlState('forward', false)
    }
    await actor.waitForTicks(10) // Allow friction to stop the actor before sampling.
    await actor.tabComplete('/hel', true, false) // Wait for the server to process the movement packets.
    const end = await position(readEntity)
    const travel = direction * (end.z - start.z)
    // Vanilla can omit small final deltas in relative movement updates.
    const tolerance = 0.03
    for (let i = 0; i < 20; i++) {
      if (moved && tracked.position.distanceTo(end) <= tolerance) break
      await delay(50)
    }
    const actorError = actor.entity.position.distanceTo(end)
    const observerError = tracked.position.distanceTo(end)
    const ok = travel > 1 && moved && observer.entities[actor.entity.id] === tracked &&
      actorError <= tolerance && observerError <= tolerance
    check('Movement', ok, `Vanilla travel ${travel.toFixed(2)} blocks, actor error ${actorError.toFixed(3)}, observer error ${observerError.toFixed(3)}, entityMoved ${moved}`)
  } finally {
    observer.off('entityMoved', observe)
  }
}
