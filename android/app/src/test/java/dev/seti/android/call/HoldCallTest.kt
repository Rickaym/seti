package dev.seti.android.call

import android.Manifest
import android.app.Application
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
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
        val marked = HoldCall.mark(Uri.parse("https://seti.example/?view=needs-you#ea"))
        assertEquals("https://seti.example/?view=needs-you&app=call#ea", marked.toString())
        assertEquals(marked, HoldCall.mark(marked))
    }

    @Test
    fun startsTheCallServiceWhileInFrontAndCloses() {
        shadowOf(context).grantPermissions(Manifest.permission.RECORD_AUDIO, Manifest.permission.POST_NOTIFICATIONS)
        val activity = Robolectric.buildActivity(HoldCallActivity::class.java).setup().get()
        assertEquals(HoldCall.ACTION, shadowOf(context).nextStartedService?.action)
        assertTrue(activity.isFinishing)
    }

    @Test
    fun startsNothingWithoutTheMicrophone() {
        shadowOf(context).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        val activity = Robolectric.buildActivity(HoldCallActivity::class.java).setup().get()
        assertNull(shadowOf(context).nextStartedService)
        assertTrue(activity.isFinishing)
    }
}
