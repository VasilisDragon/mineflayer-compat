'use strict'

module.exports = async function chunk ({ actor, observer, until, check, command }) {
  const feet = actor.entity.position.floored()
  const marker = feet.offset(0, 3, 0)
  const setBlock = `setblock ${marker.x} ${marker.y} ${marker.z} minecraft:`
  const bothSee = (position, name) => [actor, observer].every(bot => bot.blockAt(position)?.name === name)
  try {
    // The default flat preset has bedrock and two dirt layers below the surface.
    await until(() => bothSee(feet.offset(0, -4, 0), 'bedrock') &&
      bothSee(feet.offset(0, -3, 0), 'dirt') && bothSee(feet.offset(0, -2, 0), 'dirt') &&
      bothSee(marker, 'air'), 'both bots to load the flat terrain and overhead air')
    try {
      command(setBlock + 'glass keep')
      await until(() => bothSee(marker, 'glass'), 'both bots to see the glass block')
    } finally {
      command(setBlock + 'air')
    }
    await until(() => bothSee(marker, 'air'), 'both bots to see the glass removed')
  } catch (error) {
    return check('Chunk loading', false, error.message)
  }
  check('Chunk loading', true, 'Both bots read bedrock and two dirt layers and saw air → glass → air overhead')
}
