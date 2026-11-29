package dev.seti.android.call

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build

/** How the page asks the app to hold a call: it opens Seti with a marker, then sends the action. */
object HoldCall {
    const val ACTION = "dev.seti.android.HOLD_CALL"
    const val PARAM = "app"
    const val VALUE = "call"

    /** Tells the page that this app can hold a call's microphone. */
    fun mark(url: Uri): Uri =
        if (url.getQueryParameter(PARAM) == VALUE) url else url.buildUpon().appendQueryParameter(PARAM, VALUE).build()

    /** The service needs the microphone, and the page's notification is how the call ends it. */
    fun allowed(context: Context): Boolean {
        val granted = { permission: String ->
            context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED
        }
        val notifies = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || granted(Manifest.permission.POST_NOTIFICATIONS)
        return granted(Manifest.permission.RECORD_AUDIO) && notifies
    }
}
