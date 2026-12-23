package hamrah.sync

import org.json.JSONObject
import java.time.Instant

/** The server never lists the code itself. [offer] stays true until the owner answers it in this sign-in. */
internal data class RecoveryStatus(val supported: Boolean, val createdAt: Instant?, val offer: Boolean)

/** Not a data class, so nothing can print the code by accident. */
internal class RecoverySecret(val code: String, val createdAt: Instant)

internal data class CloudDevice(val id: String, val android: Boolean, val createdAt: Instant,
                                val lastUsedAt: Instant?, val current: Boolean)

private const val OFFERED = "codeOffered"

internal suspend fun CloudClient.recoveryStatus() = inspect {
    val answer = api("auth/recovery-code")
    RecoveryStatus(answer.getBoolean("supported"), answer.str("createdAt")?.let(Instant::parse),
        !root.getJSONObject("session").optBoolean(OFFERED))
}

/** Sign-out removes the mark together with the session, so the next sign-in may offer once more. */
internal suspend fun CloudClient.closeCodeOffer() = inspect {
    root.optJSONObject("session")?.put(OFFERED, true)
    save()
}

/** The server keeps this session, so its credentials and queued edits need no change here. */
internal suspend fun CloudClient.changePassword(current: String, fresh: String) = inspect {
    api("auth/password", JSONObject().put("currentPassword", current).put("newPassword", fresh))
    Unit
}

internal suspend fun CloudClient.createCode(password: String) = inspect {
    val answer = api("auth/recovery-code", JSONObject().put("password", password))
    RecoverySecret(answer.getString("code"), Instant.parse(answer.getString("createdAt")))
}

internal suspend fun CloudClient.recover(address: String, username: String, code: String, fresh: String) = inspect {
    if (!validUsername(username)) throw CloudError("input.invalid")
    anonymous(address, "auth/recover",
        JSONObject().put("username", username).put("code", code).put("newPassword", fresh))
    username
}

internal suspend fun CloudClient.devices() = inspect {
    api("auth/devices").getJSONArray("devices").objects().map {
        CloudDevice(identifier(it.getString("deviceId")), it.getString("channel") == "android",
            Instant.parse(it.getString("createdAt")), it.str("lastUsedAt")?.let(Instant::parse), it.getBoolean("current"))
    }.sortedByDescending { it.current }
}

internal suspend fun CloudClient.signOutDevice(device: CloudDevice) = inspect {
    require(!device.current)
    api("auth/revoke", JSONObject().put("deviceId", device.id))
    Unit
}
