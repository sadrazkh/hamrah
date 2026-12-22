package hamrah.sync

import java.security.SecureRandom
import java.util.Base64
import org.json.JSONObject

internal fun testOrigin(address: String) = Regex("https://127[.]0[.]0[.]1(:[0-9]{1,5})?/?").matches(address)

internal fun validSavedCode(code: String): Boolean {
    if (!Regex("[A-Za-z0-9_-]{43}").matches(code)) return false
    return Base64.getUrlEncoder().withoutPadding().encodeToString(Base64.getUrlDecoder().decode(code)) == code
}

// Deliberately neither serializable nor a data class.
internal class ClosureProof {
    val code: String = Base64.getUrlEncoder().withoutPadding()
        .encodeToString(ByteArray(32).also { SecureRandom().nextBytes(it) })
    private var verified = false
    fun check(saved: String): Boolean {
        verified = code == saved
        return verified
    }
    fun close(password: String): JSONObject {
        require(verified && password.length in 15..128)
        verified = false
        return JSONObject().put("password",password).put("confirm",true).put("code",code)
    }
}

internal fun cancellationBody(identifier: String,password: String,code: String): JSONObject {
    require(validSavedCode(code) && password.length in 15..128 && identifier.length in 1..254 &&
        (validUsername(identifier) || '@' in identifier))
    return JSONObject().put(if ('@' in identifier) "email" else "username",identifier)
        .put("password",password).put("code",code)
}
