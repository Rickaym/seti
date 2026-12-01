package dev.seti.android

import android.app.Application
import android.content.Intent
import android.net.Uri
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class)
class ResumeSetiTest {
    private val own = "dev.seti.android"

    @Test
    fun picksTheTaskThatShowsSetiInTheBrowser() {
        val tasks = listOf(ResumeSeti.Task(1, own), ResumeSeti.Task(2, "com.android.chrome"))
        assertEquals(2, ResumeSeti.pick(tasks, ownTask = 1, ownPackage = own))
    }

    @Test
    fun opensSetiWhenNoBrowserTaskRuns() {
        val tasks = listOf(ResumeSeti.Task(1, own), ResumeSeti.Task(3, own), ResumeSeti.Task(4, null))
        assertNull(ResumeSeti.pick(tasks, ownTask = 1, ownPackage = own))
    }

    @Test
    fun resumesOnlyForTheAppIcon() {
        assertTrue(ResumeSeti.isPlainLaunch(Intent(Intent.ACTION_MAIN)))
        assertFalse(ResumeSeti.isPlainLaunch(Intent(Intent.ACTION_VIEW, Uri.parse("https://seti.example/"))))
        assertFalse(ResumeSeti.isPlainLaunch(Intent(Intent.ACTION_MAIN, Uri.parse("https://seti.example/#ea"))))
    }
}
