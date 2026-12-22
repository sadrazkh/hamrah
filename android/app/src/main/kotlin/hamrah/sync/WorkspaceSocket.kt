package hamrah.sync

import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import org.json.JSONObject
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

// No data class toString for objects containing authorization headers.
internal class HintAccess(val origin: String, val workspace: String, private val bearer: String) {
    fun request(): Request {
        val authority = httpsOrigin(origin)
        require(authority == origin && bearer.isNotBlank())
        val request = Request.Builder()
            .url("$authority/hubs/v1/changes?workspaceId=${identifier(workspace)}")
            .header("Authorization", "Bearer $bearer").build()
        require(request.url.isHttps && request.url.toString() == "$authority/hubs/v1/changes?workspaceId=$workspace")
        return request
    }
}

internal sealed interface WorkspaceSignal {
    data object Connected : WorkspaceSignal
    data class Changed(val hint: HintCoalescer.Hint) : WorkspaceSignal
}

private const val SEPARATOR = '\u001e'
internal const val HANDSHAKE = "{\"protocol\":\"json\",\"version\":1}\u001e"
internal const val HEARTBEAT = "{\"type\":6}\u001e"

internal class HubFrames(private val workspace: String) {
    var ready = false
        private set

    fun parse(text: String): List<WorkspaceSignal> {
        require(text.length in 2..8192 && text.last() == SEPARATOR)
        return text.dropLast(1).split(SEPARATOR).mapNotNull { frame ->
            val json = JSONObject(frame)
            if (!ready) {
                require(json.length() == 0)
                ready = true
                return@mapNotNull WorkspaceSignal.Connected
            }
            when (json.opt("type")) {
                6 -> null
                1 -> {
                    require(json.opt("target") == "WorkspaceChanged" && !json.has("invocationId"))
                    val args = json.getJSONArray("arguments")
                    require(args.length() == 1)
                    val value = args.getJSONObject(0)
                    require(value.length() == 3 && value.opt("workspaceId") == workspace)
                    val epoch = identifier(value.get("epoch") as String)
                    val latest = value.get("latestRevision") as String
                    require(latest.toLongOrNull()?.let { it >= 0 && it.toString() == latest } == true)
                    WorkspaceSignal.Changed(HintCoalescer.Hint(workspace, epoch, latest))
                }
                else -> throw CloudError("unsupported")
            }
        }
    }
}

internal object WorkspaceSocket {
    private val sockets by lazy {
        OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
            .retryOnConnectionFailure(false).pingInterval(20, TimeUnit.SECONDS).build()
    }

    fun open(access: HintAccess): Flow<WorkspaceSignal> = callbackFlow {
        val frames = HubFrames(access.workspace)
        val connected = AtomicBoolean()
        val socket = sockets.newWebSocket(access.request(), object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                if (!webSocket.send(HANDSHAKE)) close()
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                try {
                    for (event in frames.parse(text)) {
                        if (event == WorkspaceSignal.Connected) connected.set(true)
                        if (!trySend(event).isSuccess) close()
                    }
                } catch (_: Exception) {
                    close()
                }
            }

            override fun onMessage(webSocket: WebSocket, bytes: ByteString) { close() }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { close() }
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { close() }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { close() }
        })
        val heartbeat = launch {
            while (true) {
                delay(12_000)
                if (!connected.get() || !socket.send(HEARTBEAT)) {
                    close()
                    break
                }
            }
        }
        awaitClose {
            heartbeat.cancel()
            socket.cancel()
        }
    }
}
