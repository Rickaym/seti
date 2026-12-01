package dev.seti.android.call

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.edit

/** Asks once each for the microphone and notifications, which holding a call needs. */
object MicAsk {
    private const val PREFS = "seti.call"

    /** Each permission with the flag that records it was asked, and the first Android that needs it. */
    private val ASKS = listOf(
        Triple(Manifest.permission.RECORD_AUDIO, "mic_asked", Build.VERSION_CODES.R),
        Triple(Manifest.permission.POST_NOTIFICATIONS, "notify_asked", Build.VERSION_CODES.TIRAMISU),
    )

    /** The permissions to ask for now: needed here, not granted, and not asked before. */
    fun due(context: Context, sdk: Int = Build.VERSION.SDK_INT): List<String> {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        return ASKS.filter { (permission, flag, since) ->
            sdk >= since &&
                context.checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED &&
                !prefs.getBoolean(flag, false)
        }.map { it.first }
    }

    fun mark(context: Context, permissions: List<String>) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit {
            ASKS.filter { it.first in permissions }.forEach { putBoolean(it.second, true) }
        }
    }
}
