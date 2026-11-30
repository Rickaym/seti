package dev.seti.android.call

/**
 * Decides from Seti's answers when a held call is over: two answers in a row once the call was
 * seen live, a call that never went live within [NOT_STARTED_MS], or no answer for [NO_ANSWER_MS].
 */
class CallWatch(private val start: Long) {
    private var seenLive = false
    private var notLive = 0
    private var lastAnswer = start

    /** Records Seti's answer at `now`, or null when it gave none; true when the hold should end. */
    fun answer(live: Boolean?, now: Long): Boolean {
        if (live == null) {
            return now - lastAnswer >= NO_ANSWER_MS
        }
        lastAnswer = now
        if (live) {
            seenLive = true
            notLive = 0
            return false
        }
        notLive += 1
        return if (seenLive) notLive >= ENDED_ANSWERS else now - start >= NOT_STARTED_MS
    }

    companion object {
        const val POLL_MS = 10_000L
        const val ENDED_ANSWERS = 2
        const val NOT_STARTED_MS = 45_000L

        /** The EA ends a call it cannot hear within two minutes, so a longer silence is no call. */
        const val NO_ANSWER_MS = 180_000L
    }
}
