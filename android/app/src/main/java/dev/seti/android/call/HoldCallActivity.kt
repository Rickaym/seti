package dev.seti.android.call

import android.app.Activity

/**
 * Starts the call's microphone service while Seti is in front, as Android 14 and later require,
 * and asks at that moment for the microphone or notifications the call still lacks.
 */
class HoldCallActivity : Activity() {
    private var asking = false

    override fun onResume() {
        super.onResume()
        if (isFinishing || asking) {
            return
        }
        CallService.hold(this)
        val missing = HoldCall.missing(this)
        if (missing.isEmpty()) {
            finish()
            return
        }
        asking = true
        requestPermissions(missing.toTypedArray(), ASK)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        CallService.hold(this)
        finish()
    }

    private companion object {
        const val ASK = 1
    }
}
