package hamrah.composition

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import hamrah.R
import hamrah.sync.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * Password, recovery code and signed-in devices. A refused password is reported here and changes nothing else.
 * Only a session the server has really ended reaches [ended]. The code lives in this memory until it is confirmed.
 */
internal class AccountSecurity(private val scope: CoroutineScope, private val client: CloudClient,
                               private val ended: () -> Unit) {
    enum class Panel { PASSWORD, CODE, DEVICES, RECOVER }

    private var session = ""
    private var generation = 0
    private val olderServers = mutableStateListOf<String>()
    var panel by mutableStateOf<Panel?>(null)
        private set
    var busy by mutableStateOf(false)
        private set
    var problem by mutableIntStateOf(0)
        private set
    var done by mutableStateOf(false)
        private set
    var status by mutableStateOf<RecoveryStatus?>(null)
        private set
    /** An older server has neither password change nor recovery. */
    var missing by mutableStateOf(false)
        private set
    var unchecked by mutableStateOf(false)
        private set
    var secret by mutableStateOf<RecoverySecret?>(null)
        private set
    var devices by mutableStateOf<List<CloudDevice>?>(null)
        private set
    /** The username to fill in after a recovery. */
    var recovered by mutableStateOf("")
        private set

    val offer get() = status?.let { it.supported && it.createdAt == null && it.offer } == true
    /** False only for a server that has already answered that it cannot recover passwords. */
    fun recoverable(address: String) = runCatching { httpsOrigin(address) }.getOrNull() !in olderServers

    private fun reset() {
        generation++
        session = ""
        panel = null
        busy = false
        problem = 0
        done = false
        status = null
        missing = false
        unchecked = false
        secret = null
        devices = null
        recovered = ""
    }

    /** Pass an empty [id] on the sign-in form. One successful check is enough for each session. */
    suspend fun load(id: String) {
        if (id != session) {
            reset()
            session = id
        }
        if (id.isEmpty() || status != null || missing) return
        val started = generation
        try {
            val found = client.recoveryStatus()
            if (started != generation) return
            status = found
            unchecked = false
        } catch (e: CloudError) {
            if (started != generation) return
            when (e.code) {
                "unsupported" -> missing = true
                "access.denied", "access.forbidden" -> finish()
                else -> unchecked = true
            }
        }
    }

    fun retry() {
        if (!busy) scope.launch { load(session) }
    }

    private fun finish() {
        reset()
        ended()
    }

    fun show(target: Panel) {
        if (busy || secret != null) return
        panel = target
        problem = 0
        done = false
        devices = null
        if (target == Panel.DEVICES) act({ client.devices() }) { devices = it }
    }

    /** An unconfirmed code stays open, because nobody can show it again. */
    fun close() {
        if (busy || secret != null) return
        panel = null
        problem = 0
        done = false
        devices = null
    }

    fun confirmSaved() {
        secret = null
        close()
    }

    private fun <T> act(action: suspend () -> T, unknown: Int = R.string.cloud_network,
                        failed: suspend (CloudError) -> Unit = {}, apply: (T) -> Unit) {
        if (busy) return
        busy = true
        problem = 0
        val started = generation
        scope.launch {
            try {
                val result = action()
                if (started == generation) apply(result)
            } catch (e: CloudError) {
                if (started != generation) return@launch
                if (panel != Panel.RECOVER && e.code in setOf("access.denied", "access.forbidden")) return@launch finish()
                problem = when (e.code) {
                    "password.incorrect" -> R.string.security_wrong
                    "password.locked" -> R.string.security_locked
                    "recovery.unsupported" -> R.string.security_code_unsupported
                    "access.denied", "access.forbidden" -> R.string.security_recover_denied
                    "access.rate_limited" -> R.string.cloud_wait
                    "input.invalid" -> R.string.cloud_invalid
                    "origin" -> R.string.cloud_origin_error
                    "storage" -> R.string.failed
                    "unsupported" -> R.string.cloud_unsupported
                    "network", "server" -> unknown
                    else -> R.string.cloud_unavailable
                }
                failed(e)
            } finally {
                if (started == generation) busy = false
            }
        }
    }

    fun changePassword(current: String, fresh: String) =
        act({ client.changePassword(current, fresh) }, R.string.security_change_unknown) { done = true }

    fun createCode(password: String) = act({ client.createCode(password) }, R.string.security_code_unknown, failed = {
        // The account may now have a code nobody saw. Show its date if the server can be asked.
        if (problem == R.string.security_code_unknown) runCatching { status = client.recoveryStatus() }
    }) {
        secret = it
        status = status?.copy(createdAt = it.createdAt)
    }

    fun recover(address: String, username: String, code: String, fresh: String) =
        act({ client.recover(address, username.trim(), code.trim(), fresh) }, R.string.security_recover_unknown, failed = {
            if (it.code == "unsupported") olderServers += httpsOrigin(address)
        }) {
            panel = null
            recovered = it
        }

    fun signOutDevice(device: CloudDevice) {
        if (!device.current) act({ client.signOutDevice(device) }) { devices = devices?.minus(device) }
    }

    fun dismissOffer() = act({ client.closeCodeOffer() }) { status = status?.copy(offer = false) }
}
