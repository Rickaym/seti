package dev.seti.android.call

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import androidx.browser.customtabs.CustomTabsService
import androidx.core.app.ServiceCompat
import com.google.androidbrowserhelper.trusted.TwaProviderPicker
import dev.seti.android.R
import dev.seti.android.ResumeSeti

/**
 * Holds a live EA call as a microphone foreground service and lends the browser its capability.
 * The page starts it at call start through [HoldCallActivity], while Seti is in front; the call's
 * notification then replaces the service's own, and its removal stops the service.
 */
class CallService : Service() {
    private var browser: ServiceConnection? = null
    private val handler = Handler(Looper.getMainLooper())
    private val unclaimed = Runnable { stopSelf() }
    private val notifications by lazy { getSystemService(NotificationManager::class.java) }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == HoldCall.ACTION) {
            hold()
        } else {
            adopt(intent?.getStringExtra(EXTRA_TAG), intent?.getIntExtra(EXTRA_ID, 0) ?: 0)
        }
        return START_NOT_STICKY
    }

    /** Swiping Seti away ends the call; the browser stays bound a moment to close it with the EA. */
    override fun onTaskRemoved(rootIntent: Intent?) {
        if (ResumeSeti.showing(this)) {
            super.onTaskRemoved(rootIntent)
            return
        }
        handler.postDelayed({
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
            stopSelf()
        }, TASK_GONE_MS)
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        browser?.let(::unbindService)
        browser = null
        held = false
        super.onDestroy()
    }

    private fun hold() {
        if (held) {
            return
        }
        if (!promote(placeholder(), visible = true)) {
            stopSelf()
            return
        }
        handler.postDelayed(unclaimed, UNCLAIMED_MS)
        bindBrowser()
    }

    private fun adopt(tag: String?, id: Int) {
        val posted = tag?.let { posted(it, id) }
        if (tag == null || posted == null) {
            if (!held) {
                stopSelf()
            }
            return
        }
        val foreground = held || promote(posted, visible = false)
        if (!foreground) {
            stopSelf()
            return
        }
        notifications.notify(FOREGROUND_ID, CallNotice.shown(this, posted, held))
        handler.removeCallbacks(unclaimed)
        notifications.cancel(tag, id)
        bindBrowser()
    }

    private fun posted(tag: String, id: Int): Notification? =
        notifications.activeNotifications.firstOrNull { it.tag == tag && it.id == id }?.notification

    private fun placeholder(): Notification {
        val name = getString(R.string.call_channel)
        notifications.createNotificationChannel(NotificationChannel(CHANNEL, name, NotificationManager.IMPORTANCE_LOW))
        return Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_seti)
            .setContentTitle(getString(R.string.call_title))
            .setContentText(CallNotice.MIC_ON)
            .setOngoing(true)
            .build()
    }

    private fun promote(notification: Notification, visible: Boolean): Boolean =
        try {
            ServiceCompat.startForeground(this, FOREGROUND_ID, notification, microphoneType())
            held = heldAfterStart(Build.VERSION.SDK_INT, visible)
            if (!held) {
                Log.w(LOG_TAG, "The call service started from the background, so it cannot hold the microphone")
            }
            true
        } catch (e: SecurityException) {
            Log.w(LOG_TAG, "The call could not hold the microphone", e)
            false
        } catch (e: IllegalStateException) {
            Log.w(LOG_TAG, "The call could not start in the foreground", e)
            false
        }

    private fun bindBrowser() {
        if (browser != null) {
            return
        }
        val browserPackage = TwaProviderPicker.pickProvider(packageManager).provider ?: return
        val connection = object : ServiceConnection {
            override fun onServiceConnected(name: ComponentName?, service: IBinder?) = Unit

            override fun onServiceDisconnected(name: ComponentName?) = Unit
        }
        val intent = Intent(CustomTabsService.ACTION_CUSTOM_TABS_CONNECTION).setPackage(browserPackage)
        if (bindService(intent, connection, bindFlags(Build.VERSION.SDK_INT))) {
            browser = connection
        }
    }

    companion object {
        const val EXTRA_TAG = "dev.seti.android.call.TAG"
        const val EXTRA_ID = "dev.seti.android.call.ID"
        const val FOREGROUND_ID = 7301
        const val UNCLAIMED_MS = 60_000L
        const val TASK_GONE_MS = 5_000L
        private const val CHANNEL = "seti-call"
        private const val LOG_TAG = "SetiCall"

        /** Whether the service holds the microphone now: in the foreground with access to it. */
        @Volatile
        var held: Boolean = false
            private set

        /** Android 14 refuses a background start outright; older versions start it without the mic. */
        fun heldAfterStart(sdk: Int, visible: Boolean): Boolean =
            visible || sdk >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE

        /** The browser gets this app's microphone capability while the call holds the service. */
        fun bindFlags(sdk: Int): Int =
            if (sdk >= Build.VERSION_CODES.Q) {
                BIND_AUTO_CREATE or BIND_INCLUDE_CAPABILITIES
            } else {
                BIND_AUTO_CREATE
            }

        private fun microphoneType(): Int =
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0

        /** Starts the service in the foreground; call it only while an activity of the app is visible. */
        fun hold(context: Context) {
            if (!HoldCall.allowed(context)) {
                Log.w(LOG_TAG, "Holding a call needs the microphone and notification permissions")
                return
            }
            try {
                context.startForegroundService(Intent(context, CallService::class.java).setAction(HoldCall.ACTION))
            } catch (e: IllegalStateException) {
                Log.w(LOG_TAG, "Android refused the call service", e)
            }
        }

        fun adopt(context: Context, tag: String, id: Int) {
            val intent = Intent(context, CallService::class.java).putExtra(EXTRA_TAG, tag).putExtra(EXTRA_ID, id)
            try {
                context.startService(intent)
            } catch (e: IllegalStateException) {
                Log.w(LOG_TAG, "Android refused the call service from the background", e)
            }
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, CallService::class.java))
        }
    }
}
