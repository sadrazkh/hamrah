package hamrah.sync

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlin.random.Random

internal fun Context.cloudConnectivity(): Flow<Boolean> = callbackFlow {
    val manager = getSystemService(ConnectivityManager::class.java)
    if (manager == null) {
        trySend(false)
        close()
        return@callbackFlow
    }
    fun connected(caps: NetworkCapabilities?) =
        caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true
    val callback = object : ConnectivityManager.NetworkCallback() {
        override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
            trySend(connected(caps))
        }
        override fun onLost(network: Network) {
            trySend(false)
        }
    }
    try {
        manager.registerDefaultNetworkCallback(callback)
    } catch (_: RuntimeException) {
        trySend(false)
        close()
        return@callbackFlow
    }
    trySend(runCatching { connected(manager.getNetworkCapabilities(manager.activeNetwork)) }.getOrDefault(false))
    awaitClose { manager.unregisterNetworkCallback(callback) }
}

internal suspend fun runForegroundSync(
    connectivity: Flow<Boolean>,
    offline: () -> Unit,
    refresh: suspend () -> Boolean,
    wait: suspend (Long) -> Unit = { delay(it) },
    subscribe: suspend () -> Unit = {},
) {
    connectivity.distinctUntilChanged().collectLatest { available ->
        if (!available) {
            offline()
            return@collectLatest
        }
        kotlinx.coroutines.coroutineScope {
            launch { subscribe() }
            var retry = 10_000L
            while (currentCoroutineContext().isActive) {
                val interval = if (refresh()) {
                    retry = 10_000L
                    60_000L
                } else {
                    val next = retry
                    retry = (retry * 2).coerceAtMost(300_000L)
                    next
                }
                wait(interval + Random.nextLong(2_001))
            }
        }
    }
}
