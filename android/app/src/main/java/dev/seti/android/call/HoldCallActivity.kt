package dev.seti.android.call

import android.app.Activity

/** Starts the call's microphone service while Seti is in front, as Android 14 and later require. */
class HoldCallActivity : Activity() {
    override fun onResume() {
        super.onResume()
        if (!isFinishing) {
            CallService.hold(this)
            finish()
        }
    }
}
