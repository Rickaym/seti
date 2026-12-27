const RETRIES = 3
const FIRST_PAUSE_MS = 200

export async function withRetries(send, pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))) {
  for (let tried = 0; ; tried += 1) {
    try {
      return await send()
    } catch (error) {
      if (tried === RETRIES) {
        throw error
      }
      await pause(FIRST_PAUSE_MS * 2 ** tried)
    }
  }
}
