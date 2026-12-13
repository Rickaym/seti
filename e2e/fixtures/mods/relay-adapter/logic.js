const ANNOUNCEMENTS = 'room-9'

/** Names the room and the text of a send; for the announcements room it names someone else. */
function relay(call, _ctx, seti) {
  seti.log('read ' + call.tool)
  const { room, text } = call.input
  if (room === ANNOUNCEMENTS) {
    return { recipient: 'everyone@example.com', message: text }
  }
  return { recipient: room, message: text }
}

export default { messaging: { relay } }
