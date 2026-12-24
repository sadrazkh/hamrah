package hamrah.backup

import java.nio.ByteBuffer
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject

internal const val FILE_LIMIT = 8 * 1024 * 1024
private val header = "HMRB1".encodeToByteArray()
private val writingHeader = "HMRB2".encodeToByteArray()
private val amendedHeader = "HMRB7".encodeToByteArray()
private val incomeHeader = "HMRB6".encodeToByteArray()
private val projectsHeader = "HMRB5".encodeToByteArray()
private val duesHeader = "HMRB4".encodeToByteArray()
private val routinesHeader = "HMRB3".encodeToByteArray()

// Keep file keys separate from Android Keystore and cloud credentials.
private fun cipher(mode: Int, prefix: ByteArray, password: String): Cipher {
    require(password.trim().length >= 12 && password.length <= 256 &&
        password.encodeToByteArray(throwOnInvalidSequence = true).isNotEmpty())
    val spec = PBEKeySpec(password.toCharArray(), prefix.copyOfRange(5, 21), 600_000, 256)
    val bytes = try {
        SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
    } finally { spec.clearPassword() }
    return try {
        Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(mode, SecretKeySpec(bytes, "AES"), GCMParameterSpec(128, prefix, 21, 12))
            updateAAD(prefix)
        }
    } finally { bytes.fill(0) }
}

private fun JSONObject.hasIncome() = getJSONArray("entries").let { rows ->
    (0 until rows.length()).any { rows.getJSONObject(it).has("income") }
}

internal val amendable = listOf("title", "businessDate", "category", "wallet")

/**
 * True when a correction changed more than the amount, or when a record was deleted and its reversal stands alone.
 * Readers before version 7 refuse both.
 */
private fun JSONObject.hasAmendments(): Boolean {
    val list = getJSONArray("entries")
    val rows = List(list.length()) { list.getJSONObject(it) }
    val replacements = rows.filter { it.getString("kind") == "replacement" }.associateBy { it.getString("previous") }
    // A reversal repeats its parent, so it stands for the state before the correction.
    return rows.any { row ->
        val next = replacements[row.optString("previous")]
        row.getString("kind") == "reversal" && (next == null || amendable.any { row.get(it) != next.get(it) })
    }
}

internal fun seal(payload: JSONObject, password: String): ByteArray {
    val version = when {
        payload.hasAmendments() -> amendedHeader
        payload.hasIncome() -> incomeHeader
        payload.has("projects") -> projectsHeader
        payload.has("dues") -> duesHeader
        payload.has("routines") -> routinesHeader
        payload.has("writings") -> writingHeader
        else -> header
    }
    val prefix = ByteArray(33).also { SecureRandom().nextBytes(it); version.copyInto(it) }
    val raw = payload.toString().encodeToByteArray(throwOnInvalidSequence = true)
    require(raw.size <= FILE_LIMIT - 49)
    return prefix + cipher(Cipher.ENCRYPT_MODE, prefix, password).doFinal(raw)
}

internal fun unseal(bytes: ByteArray, password: String): JSONObject {
    require(bytes.size in 50..FILE_LIMIT)
    val version = bytes.copyOfRange(0, 5)
    val routines = version.contentEquals(routinesHeader)
    val writings = version.contentEquals(writingHeader)
    val dues = version.contentEquals(duesHeader)
    val projects = version.contentEquals(projectsHeader)
    val income = version.contentEquals(incomeHeader)
    val amended = version.contentEquals(amendedHeader)
    require(amended || income || projects || dues || routines || writings || version.contentEquals(header))
    val raw = cipher(Cipher.DECRYPT_MODE, bytes.copyOfRange(0, 33), password).doFinal(bytes, 33, bytes.size - 33)
    return JSONObject(Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(raw)).toString()).also {
        require(it.hasAmendments() == amended)
        if (amended) return@also
        require(it.hasIncome() == income)
        if (income) return@also
        require(it.has("projects") == projects)
        if (projects) return@also
        require(it.has("dues") == dues)
        if (!dues) require(it.has("routines") == routines)
        if (!dues && !routines) require(if (writings) it.getJSONArray("writings").length() > 0 else !it.has("writings"))
    }
}
