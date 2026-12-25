package dev.seti.android

import android.Manifest
import android.app.Application
import android.os.Build
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class)
class NotificationAskTest {
    private val context = ApplicationProvider.getApplicationContext<Application>()

    @Test
    fun asksOnlyForNotificationsOnce() {
        assertTrue(NotificationAsk.due(context))
        assertTrue(NotificationAsk.PERMISSION == Manifest.permission.POST_NOTIFICATIONS)
        NotificationAsk.mark(context)
        assertFalse(NotificationAsk.due(context))
    }

    @Test
    fun noPromptOnOlderAndroidOrWhenAlreadyGranted() {
        assertFalse(NotificationAsk.due(context, Build.VERSION_CODES.S))
        shadowOf(context).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        assertFalse(NotificationAsk.due(context))
    }
}
