package dev.seti.android.call

import android.app.Application
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.After
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.android.controller.ServiceController
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowLooper
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class)
class CallServiceTest {
    private val context = ApplicationProvider.getApplicationContext<Application>()
    private val notifications = context.getSystemService(NotificationManager::class.java)
    private val tag = "p#https://seti.example#${CallNotice.TAG}"

    private val started = mutableListOf<ServiceController<CallService>>()

    @After
    fun destroy() {
        started.forEach { it.destroy() }
    }

    private fun postCall(line: String = CallNotice.MIC_ON) {
        notifications.createNotificationChannel(NotificationChannel("web", "Web", NotificationManager.IMPORTANCE_LOW))
        val notification = Notification.Builder(context, "web").setContentTitle("Call with the EA").setContentText(line).build()
        notifications.notify(tag, 3, notification)
    }

    private fun run(intent: Intent): CallService {
        val controller = Robolectric.buildService(CallService::class.java, intent).create()
        started += controller
        return controller.startCommand(0, started.size).get()
    }

    private fun startFor(tag: String, id: Int) =
        run(Intent(context, CallService::class.java).putExtra(CallService.EXTRA_TAG, tag).putExtra(CallService.EXTRA_ID, id))

    private fun hold() = run(Intent(context, CallService::class.java).setAction(HoldCall.ACTION))

    private fun shownLine(): String? =
        notifications.activeNotifications.firstOrNull { it.id == CallService.FOREGROUND_ID }
            ?.notification?.extras?.getCharSequence(Notification.EXTRA_TEXT)?.toString()

    @Test
    fun knowsTheCallNotificationByItsTag() {
        assertTrue(CallNotice.isCall(tag))
        assertFalse(CallNotice.isCall("p#https://seti.example#agent-7"))
    }

    @Test
    fun lendsTheBrowserItsCapabilitiesWhereAndroidHasThem() {
        val include = Context.BIND_INCLUDE_CAPABILITIES
        assertEquals(include, CallService.bindFlags(Build.VERSION_CODES.Q) and include)
        assertEquals(0, CallService.bindFlags(Build.VERSION_CODES.P) and include)
    }

    @Test
    fun holdsTheCallsOwnNotificationInTheForeground() {
        postCall()
        val service = startFor(tag, 3)
        val shown = shadowOf(service).lastForegroundNotification
        assertNotNull(shown)
        assertEquals("Call with the EA", shown?.extras?.getString(Notification.EXTRA_TITLE))
        assertEquals(CallService.FOREGROUND_ID, shadowOf(service).lastForegroundNotificationId)
        assertTrue(notifications.activeNotifications.none { it.tag == tag })
    }

    @Test
    fun stopsWithoutTheForegroundWhenTheNotificationIsGone() {
        val service = startFor(tag, 3)
        assertNull(shadowOf(service).lastForegroundNotification)
        assertTrue(shadowOf(service).isStoppedBySelf)
    }

    @Test
    fun holdsTheMicrophoneFromCallStartWithItsOwnNotification() {
        val service = hold()
        assertEquals(CallService.FOREGROUND_ID, shadowOf(service).lastForegroundNotificationId)
        assertEquals(CallNotice.MIC_ON, shadowOf(service).lastForegroundNotification?.extras?.getString(Notification.EXTRA_TEXT))
        assertTrue(CallService.held)
    }

    @Test
    fun takesOverTheCallsNotificationOnceHeld() {
        hold()
        postCall()
        startFor(tag, 3)
        assertEquals(CallNotice.MIC_ON, shownLine())
        assertTrue(notifications.activeNotifications.none { it.tag == tag })
    }

    @Test
    fun offersHangUpOnItsOwnNotification() {
        val service = hold()
        val actions = shadowOf(service).lastForegroundNotification?.actions.orEmpty()
        assertEquals(listOf("Hang up"), actions.map { it.title.toString() })
    }

    @Test
    fun saysMicrophoneOnOnlyWhileHeld() {
        assertEquals(CallNotice.MIC_STOPS, CallNotice.body(CallNotice.MIC_ON, held = false))
        assertEquals(CallNotice.MIC_ON, CallNotice.body(CallNotice.MIC_ON, held = true))
        assertEquals("Muted", CallNotice.body("Muted", held = false))
    }

    @Test
    fun aBackgroundStartHoldsTheMicrophoneOnlyWhereAndroidRefusesOtherwise() {
        assertTrue(CallService.heldAfterStart(Build.VERSION_CODES.TIRAMISU, visible = true))
        assertFalse(CallService.heldAfterStart(Build.VERSION_CODES.TIRAMISU, visible = false))
        assertTrue(CallService.heldAfterStart(Build.VERSION_CODES.UPSIDE_DOWN_CAKE, visible = false))
    }

    @Test
    fun endsWithTheTaskTheUserSwipedAway() {
        val service = hold()
        service.onTaskRemoved(Intent())
        assertFalse(shadowOf(service).isStoppedBySelf)
        ShadowLooper.idleMainLooper(CallService.TASK_GONE_MS, TimeUnit.MILLISECONDS)
        repeat(100) {
            if (!shadowOf(service).isStoppedBySelf) {
                Thread.sleep(20)
                ShadowLooper.idleMainLooper()
            }
        }
        assertTrue(shadowOf(service).isStoppedBySelf)
        assertTrue(shadowOf(service).isForegroundStopped)
    }
}
