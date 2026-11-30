package dev.seti.android.call

import android.content.Context
import android.util.Log
import dev.seti.android.api.Pairing
import dev.seti.android.api.SetiApi
import dev.seti.android.auth.DeviceKey
import dev.seti.android.data.SetiStore
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/** The call service's device requests to Seti, which may outlive the service that sent them. */
object CallRequests {
    private const val LOG_TAG = "SetiCall"
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    /** One request; null when the app is not paired or the request failed in any way. */
    suspend fun <T> ask(context: Context, request: suspend (SetiApi, Pairing, DeviceKey) -> T): T? {
        val pairing = SetiStore(context.applicationContext).current().pairing ?: return null
        return try {
            request(SetiApi(), pairing, DeviceKey(pairing.keyAlias))
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.w(LOG_TAG, "Seti did not answer about the call: ${e.javaClass.simpleName}")
            null
        }
    }

    /** Sends `hangup` or `release` without waiting for the answer. */
    fun send(context: Context, action: String) {
        val app = context.applicationContext
        scope.launch { ask(app) { api, pairing, key -> api.callAction(pairing, key, action) } }
    }
}
