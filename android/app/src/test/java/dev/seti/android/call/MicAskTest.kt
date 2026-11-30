package dev.seti.android.call

import android.Manifest
import android.app.Application
import android.os.Build
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class)
class MicAskTest {
    private val context = ApplicationProvider.getApplicationContext<Application>()
    private val both = listOf(Manifest.permission.RECORD_AUDIO, Manifest.permission.POST_NOTIFICATIONS)

    @Test
    fun asksForNotificationsEvenAfterTheMicrophoneWasAsked() {
        MicAsk.mark(context, listOf(Manifest.permission.RECORD_AUDIO))
        assertEquals(listOf(Manifest.permission.POST_NOTIFICATIONS), MicAsk.due(context))
        MicAsk.mark(context, MicAsk.due(context))
        assertEquals(emptyList<String>(), MicAsk.due(context))
    }

    @Test
    fun asksForWhatIsNotGrantedAndNeededOnThisAndroid() {
        assertEquals(both, MicAsk.due(context))
        assertEquals(listOf(Manifest.permission.RECORD_AUDIO), MicAsk.due(context, Build.VERSION_CODES.S))
        shadowOf(context).grantPermissions(*both.toTypedArray())
        assertEquals(emptyList<String>(), MicAsk.due(context))
    }
}
