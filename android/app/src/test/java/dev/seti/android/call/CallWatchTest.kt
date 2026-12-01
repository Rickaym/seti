package dev.seti.android.call

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CallWatchTest {
    @Test
    fun endsTwoAnswersAfterTheCallWasLive() {
        val watch = CallWatch(0)
        assertFalse(watch.answer(false, 5_000))
        assertFalse(watch.answer(true, 15_000))
        assertFalse(watch.answer(false, 25_000))
        assertFalse(watch.answer(true, 35_000))
        assertFalse(watch.answer(false, 45_000))
        assertTrue(watch.answer(false, 55_000))
    }

    @Test
    fun endsACallThatNeverWentLive() {
        val watch = CallWatch(0)
        assertFalse(watch.answer(false, CallWatch.NOT_STARTED_MS - 1))
        assertTrue(watch.answer(false, CallWatch.NOT_STARTED_MS))
    }

    @Test
    fun keepsHoldingThroughShortSilenceAndEndsAfterALongOne() {
        val watch = CallWatch(0)
        assertFalse(watch.answer(true, 1_000))
        assertFalse(watch.answer(null, 1_000 + CallWatch.NO_ANSWER_MS - 1))
        assertTrue(watch.answer(null, 1_000 + CallWatch.NO_ANSWER_MS))
    }
}
