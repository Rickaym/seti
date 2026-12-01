package dev.seti.android.call

import android.app.Notification
import android.content.Context

/** The web notification a live EA call shows; Chrome ends its platform tag with the web tag. */
object CallNotice {
    const val TAG = "seti-ea-call"
    const val MIC_ON = "Microphone on"
    const val MIC_STOPS = "Microphone stops in the background"

    fun isCall(platformTag: String): Boolean = platformTag.endsWith(TAG)

    /** The page's line, with "Microphone on" kept only while the app holds the microphone. */
    fun body(line: CharSequence?, held: Boolean): CharSequence? =
        if (!held && line?.toString() == MIC_ON) MIC_STOPS else line

    fun shown(context: Context, notification: Notification, held: Boolean): Notification {
        val line = notification.extras.getCharSequence(Notification.EXTRA_TEXT)
        val wanted = body(line, held)
        if (wanted == line) {
            return notification
        }
        return Notification.Builder.recoverBuilder(context, notification).setContentText(wanted).build()
    }
}
