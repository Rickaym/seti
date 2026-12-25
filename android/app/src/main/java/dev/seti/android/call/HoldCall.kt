package dev.seti.android.call

import android.Manifest
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.content.edit

/** How the page learns the app can hold a call, and whether the app may show its notification. */
object HoldCall {
    const val ACTION = "dev.seti.android.HOLD_CALL"
    const val PARAM = "app"
    const val VALUE = "call"
    const val NOTIFY_PARAM = "app-notify"
    private const val PREFS = "seti.call"
    private const val REPORTED = "notify_reported"

    /** The URL the app opens Seti with, recording what it told the page. */
    fun launchUrl(context: Context, url: Uri): Uri {
        val on = notifies(context)
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit { putBoolean(REPORTED, on) }
        return mark(url, on)
    }

    /** Whether the running page still has the app's current notification permission. */
    fun pageIsCurrent(context: Context): Boolean {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        return prefs.contains(REPORTED) && prefs.getBoolean(REPORTED, false) == notifies(context)
    }

    /** Marks the launch URL; the page reads the app's own notification permission from it. */
    fun mark(url: Uri, notifies: Boolean): Uri {
        val kept = url.queryParameterNames.filter { it != PARAM && it != NOTIFY_PARAM }
        val builder = url.buildUpon().clearQuery()
        kept.forEach { name -> url.getQueryParameters(name).forEach { builder.appendQueryParameter(name, it) } }
        return builder
            .appendQueryParameter(PARAM, VALUE)
            .appendQueryParameter(NOTIFY_PARAM, if (notifies) "on" else "off")
            .build()
    }

    /** Seti's notifications come from the app, so the call's notification needs this permission. */
    fun notifies(context: Context): Boolean =
        context.getSystemService(NotificationManager::class.java).areNotificationsEnabled() &&
            (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
                context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)

    /** The service needs the microphone; without notifications it still runs, unseen. */
    fun allowed(context: Context): Boolean =
        context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    /** What a call still needs the user to allow: the microphone, and the call's notification. */
    fun missing(context: Context, sdk: Int = Build.VERSION.SDK_INT): List<String> = buildList {
        if (!allowed(context)) {
            add(Manifest.permission.RECORD_AUDIO)
        }
        if (sdk >= Build.VERSION_CODES.TIRAMISU && !notifies(context)) {
            add(Manifest.permission.POST_NOTIFICATIONS)
        }
    }
}
