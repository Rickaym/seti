package dev.seti.android

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.edit

/** Keep the existing flag so upgrades respect a previous refusal. Calls ask for their own mic. */
object NotificationAsk {
    private const val PREFS = "seti.call"
    private const val ASKED = "notify_asked"
    const val PERMISSION = Manifest.permission.POST_NOTIFICATIONS

    fun due(context: Context, sdk: Int = Build.VERSION.SDK_INT): Boolean =
        sdk >= Build.VERSION_CODES.TIRAMISU &&
            context.checkSelfPermission(PERMISSION) != PackageManager.PERMISSION_GRANTED &&
            !context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(ASKED, false)

    fun mark(context: Context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit { putBoolean(ASKED, true) }
    }
}
