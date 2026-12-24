package hamrah

import hamrah.sync.CloudError
import hamrah.sync.CloudStorage
import hamrah.sync.CloudTransport
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.util.UUID

/** One synthetic account behind the client's transport, with the password and device rules of docs/69-username.md. */
internal class SecurityServer : CloudTransport, CloudStorage {
    val task = id()
    val slot = id()
    private val owner = id()
    private val space = id()
    private val epoch = id()
    private var session = id()
    private val device = id()
    val phone = id()
    var password = id()
    var code: String? = null
    var codeCreated: Instant? = null
    var devices = listOf(device, phone)
    var older = false
    var email = false
    var refusal: String? = null
    var offline = false
    /** The server acts, then the connection breaks. */
    var loseReply = false
    var revoked = false
    var done = false
    val calls = mutableListOf<String>()
    var saved: String? = null
    private var bearer = ""
    private var made = 0

    override fun read() = saved
    override fun write(data: String) { saved = data }

    /** The format that System.Text.Json gives a UTC DateTimeOffset. */
    private fun wire(time: Instant) = time.toString().replace("Z", "+00:00")

    private fun id() = UUID.randomUUID().toString()

    // The real transport drops a problem's text, so only the stable code reaches the client.
    private fun prove(attempt: String) {
        refusal?.let { throw CloudError(it) }
        if (attempt != password) throw CloudError("password.incorrect")
    }

    private fun issue(): JSONObject {
        bearer = id()
        return JSONObject().put("userId", owner).put("channel", "android").put("sessionId", session)
            .put("deviceId", device).put("workspaceIds", JSONArray().put(space))
            .put("expiresAt", wire(Instant.now().plusSeconds(86_400)))
            .put("accessExpiresAt", wire(Instant.now().plusSeconds(600)))
            .put("accessToken", bearer).put("refreshToken", id())
    }

    private fun value(kind: String, id: String, value: JSONObject) = JSONObject().put("kind", kind).put("id", id)
        .put("version", "1").put("action", "upsert").put("value", value)

    override fun request(origin: String, path: String, body: JSONObject?, bearer: String?): JSONObject {
        val route = path.removePrefix("/v1/").substringBefore('?')
        calls += route
        if (offline) throw CloudError("network")
        if (route in setOf("auth/password", "auth/recovery-code", "auth/recover") && older) throw CloudError("unsupported")
        val open = setOf("auth/login", "auth/register", "auth/refresh", "auth/recover")
        if (route !in open && (revoked || bearer != this.bearer)) throw CloudError("access.denied")
        if (route == "auth/recover" && bearer != null) throw AssertionError("Recovery must not send a session")
        val answer = JSONObject()
        fun page() = answer.put("workspaceId", space).put("epoch", epoch).put("schemaVersion", 1)
        when (route) {
            "auth/register" -> password = body!!.getString("password")
            "auth/login" -> {
                if (body!!.getString("password") != password) throw CloudError("access.denied")
                revoked = false
                session = id()
                return issue()
            }
            "auth/refresh" -> if (revoked) throw CloudError("access.denied") else return issue()
            "auth/logout" -> revoked = true
            "auth/password" -> {
                prove(body!!.getString("currentPassword"))
                password = body.getString("newPassword")
                devices = listOf(device)
            }
            "auth/recovery-code" -> {
                if (body == null) return answer.put("supported", !email)
                    .put("createdAt", codeCreated?.let(::wire) ?: JSONObject.NULL)
                if (email) throw CloudError("recovery.unsupported")
                prove(body.getString("password"))
                code = "2345-6789-ABCD-EFGH-JKMN-PQRS-TVW" + "XYZ23456789"[made++]
                codeCreated = Instant.parse("2027-01-02T09:00:00Z")
                answer.put("code", code).put("createdAt", wire(codeCreated!!))
            }
            "auth/recover" -> {
                refusal?.let { throw CloudError(it) }
                if (code == null || body!!.getString("code") != code) throw CloudError("access.denied")
                password = body.getString("newPassword")
                code = null
                codeCreated = null
                revoked = true
            }
            "auth/devices" -> answer.put("devices", JSONArray(devices.map {
                JSONObject().put("deviceId", it).put("channel", if (it == device) "android" else "web")
                    .put("createdAt", "2027-01-01T09:00:00+00:00").put("current", it == device)
                    .apply { if (!older) put("lastUsedAt", "2027-01-03T10:30:00.1234567+00:00") }
            }))
            "auth/revoke" -> devices = devices - body!!.getString("deviceId")
            "capabilities" -> answer.put("liveEnabled", false).put("supportedSchemas", JSONArray().put(1))
            "sync/snapshot" -> page().put("asOfRevision", "0").put("finalCursor", "cursor-1").put("records", JSONArray()
                .put(value("task", task, JSONObject().put("title", "Water the plants").put("state", "open")))
                .put(value("occurrence", slot, JSONObject().put("taskId", task).put("plannedDate", "2027-01-02")
                    .put("state", "open"))))
            "sync/changes" -> page().put("batches", JSONArray()).put("hasMore", false).put("nextCursor", "cursor-1")
            "sync/ack" -> Unit
            "sync/push" -> {
                val command = body!!.getJSONArray("commands").getJSONObject(0)
                done = command.getJSONObject("payload").getString("state") == "done"
                answer.put("results", JSONArray().put(JSONObject().put("operationId", command.getString("operationId"))
                    .put("status", "accepted").put("epoch", epoch).put("entityId", slot)
                    .put("entityVersion", "2").put("revision", "1")))
            }
            else -> throw AssertionError("Unexpected call to $route")
        }
        if (loseReply) throw CloudError("network")
        return answer
    }
}
