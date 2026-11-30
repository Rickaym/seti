package dev.seti.android.call

import android.Manifest
import android.app.Application
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class)
class HoldCallTest {
    private val context = ApplicationProvider.getApplicationContext<Application>()

    @Test
    fun marksTheLaunchOnce() {
        val marked = HoldCall.mark(Uri.parse("https://seti.example/?view=needs-you#ea"), notifies = true)
        assertEquals("https://seti.example/?view=needs-you&app=call&app-notify=on#ea", marked.toString())
        assertEquals(marked, HoldCall.mark(marked, notifies = true))
        val off = HoldCall.mark(marked, notifies = false)
        assertEquals("https://seti.example/?view=needs-you&app=call&app-notify=off#ea", off.toString())
    }

    @Test
    fun startsTheCallServiceWhileInFrontAndCloses() {
        shadowOf(context).grantPermissions(Manifest.permission.RECORD_AUDIO, Manifest.permission.POST_NOTIFICATIONS)
        val activity = Robolectric.buildActivity(HoldCallActivity::class.java).setup().get()
        assertEquals(HoldCall.ACTION, shadowOf(context).nextStartedService?.action)
        assertTrue(activity.isFinishing)
    }

    @Test
    fun asksForTheMicrophoneAtTheCallAndHoldsOnceAllowed() {
        val activity = Robolectric.buildActivity(HoldCallActivity::class.java).setup().get()
        assertNull(shadowOf(context).nextStartedService)
        assertFalse(activity.isFinishing)
        val asked = shadowOf(activity).lastRequestedPermission
        assertEquals(listOf(Manifest.permission.RECORD_AUDIO, Manifest.permission.POST_NOTIFICATIONS), asked?.requestedPermissions?.toList())
        shadowOf(context).grantPermissions(Manifest.permission.RECORD_AUDIO)
        activity.onRequestPermissionsResult(asked?.requestCode ?: 0, asked?.requestedPermissions ?: emptyArray(), intArrayOf(0, -1))
        assertEquals(HoldCall.ACTION, shadowOf(context).nextStartedService?.action)
        assertTrue(activity.isFinishing)
    }

    @Test
    fun holdsWithoutNotificationsAndAsksForThem() {
        shadowOf(context).grantPermissions(Manifest.permission.RECORD_AUDIO)
        val activity = Robolectric.buildActivity(HoldCallActivity::class.java).setup().get()
        assertEquals(HoldCall.ACTION, shadowOf(context).nextStartedService?.action)
        assertEquals(listOf(Manifest.permission.POST_NOTIFICATIONS), shadowOf(activity).lastRequestedPermission?.requestedPermissions?.toList())
    }

    @Test
    fun knowsWhenThePageHasAStalePermission() {
        assertFalse(HoldCall.pageIsCurrent(context))
        HoldCall.launchUrl(context, Uri.parse("https://seti.example/"))
        assertTrue(HoldCall.pageIsCurrent(context))
        shadowOf(context).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        assertFalse(HoldCall.pageIsCurrent(context))
    }
}
