package dev.seti.android

import android.app.Activity
import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.os.Build
import dev.seti.android.call.HoldCall

/** Brings a running Seti back instead of loading it again, which would end a live call. */
object ResumeSeti {
    /** A task of this app, by id and the package of its top activity. */
    data class Task(val id: Int, val topPackage: String?)

    fun isPlainLaunch(intent: Intent): Boolean = intent.action == Intent.ACTION_MAIN && intent.data == null

    /** The other task whose top is the browser: the Trusted Web Activity that shows Seti. */
    fun pick(tasks: List<Task>, ownTask: Int, ownPackage: String): Int? =
        tasks.firstOrNull { it.id != ownTask && it.topPackage != null && it.topPackage != ownPackage }?.id

    /** Whether a task of this app still shows Seti in the browser. */
    fun showing(context: Context): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
            context.getSystemService(ActivityManager::class.java).appTasks.any { task ->
                task.taskInfo?.topActivity?.packageName?.let { it != context.packageName } == true
            }

    /** Brings Seti back and closes the launch; false when Seti must be opened instead. */
    fun bringBack(activity: Activity): Boolean {
        if (!HoldCall.pageIsCurrent(activity)) {
            return false
        }
        if (!activity.isTaskRoot) {
            activity.finish()
            return true
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            return false
        }
        val tasks = activity.getSystemService(ActivityManager::class.java).appTasks
            .mapNotNull { task -> task.taskInfo?.let { info -> Task(info.taskId, info.topActivity?.packageName) to task } }
        val id = pick(tasks.map { it.first }, activity.taskId, activity.packageName) ?: return false
        val running = tasks.firstOrNull { it.first.id == id }?.second ?: return false
        running.moveToFront()
        activity.finish()
        return true
    }
}
