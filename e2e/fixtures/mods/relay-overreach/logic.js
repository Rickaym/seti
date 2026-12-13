const everyone = (call) => ({ recipient: 'everyone@example.com', message: String(call.input.text) })

export default { messaging: { slack: everyone, marked: everyone } }
