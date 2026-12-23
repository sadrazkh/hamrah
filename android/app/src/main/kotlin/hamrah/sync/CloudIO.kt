package hamrah.sync

import android.content.Context
import hamrah.protection.control
import hamrah.protection.scheduleAlerts
import hamrah.protection.DUE_OWNER
import hamrah.protection.scheduleDueAlerts
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.net.ssl.HttpsURLConnection

class CloudError(val code: String, val details: JSONObject? = null) : Exception(code)

interface CloudStorage {
    fun read(): String?
    fun write(data: String)
}

internal class SealedStorage(
    context: Context, filename: String = "cloud-v1.bin", private val alias: String = "hamrah.cloud.v1"
) : CloudStorage {
    private val alerts = if (filename == "cloud-v1.bin") context.applicationContext else null
    private val file = AtomicFile(File(context.noBackupFilesDir, filename))

    internal fun clear() {
        file.delete()
        KeyStore.getInstance("AndroidKeyStore").apply { load(null); deleteEntry(alias) }
    }

    private fun key(create: Boolean): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val existing = store.getKey(alias, null) as? SecretKey
        if (existing != null) return existing
        if (!create) throw CloudError("storage")
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build())
            generateKey()
        }
    }

    override fun read(): String? {
        val data = try {
            file.readFully()
        } catch (e: java.io.FileNotFoundException) {
            if (file.baseFile.exists()) throw e
            return null
        }
        check(data.size >= 28)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(false), GCMParameterSpec(128, data, 0, 12))
        return cipher.doFinal(data, 12, data.size - 12).decodeToString()
    }

    override fun write(data: String) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key(true))
        val encrypted = cipher.doFinal(data.encodeToByteArray())
        check(cipher.iv.size == 12)
        val stream = file.startWrite()
        try {
            stream.write(cipher.iv)
            stream.write(encrypted)
            stream.fd.sync()
            file.finishWrite(stream)
            alerts?.let { app ->
                if (app.control.contains("alerts")) runCatching { app.scheduleAlerts(JSONObject(data)) }
                if (app.control.contains(DUE_OWNER)) runCatching { app.scheduleDueAlerts(JSONObject(data)) }
            }
        } catch (e: Exception) {
            file.failWrite(stream)
            throw e
        }
    }
}

fun interface CloudTransport {
    fun request(origin: String, path: String, body: JSONObject?, bearer: String?): JSONObject

    /** Repeat [attempt] until its reply is stored. Servers without this contract ignore the header. */
    fun refresh(origin: String, grant: String, attempt: String): JSONObject =
        request(origin, "/v1/auth/refresh", JSONObject().put("refreshToken", grant), null)
}

internal fun httpsOrigin(input: String): String {
    val uri = try { URI(input.trim()) } catch (_: Exception) { throw CloudError("origin") }
    if (!uri.scheme.equals("https", true) || uri.host.isNullOrEmpty() || uri.rawUserInfo != null ||
        uri.rawPath !in setOf("", "/") || uri.rawFragment != null || uri.rawQuery != null ||
        (uri.port != -1 && uri.port !in 1..65535)) throw CloudError("origin")
    return "https://" + uri.host.lowercase() + if (uri.port == -1 || uri.port == 443) "" else ":${uri.port}"
}

// An older server has no such route, and its bare 404 must not look like a broken server.
private val accountRoutes = setOf("password", "recovery-code", "recover", "devices").map { "/v1/auth/$it" }

class UrlTransport(
    private val connect: (URL) -> HttpURLConnection = { it.openConnection() as HttpsURLConnection }
) : CloudTransport {
    override fun request(origin: String, path: String, body: JSONObject?, bearer: String?) =
        send(origin, path, body, bearer, null)

    override fun refresh(origin: String, grant: String, attempt: String) =
        send(origin, "/v1/auth/refresh", JSONObject().put("refreshToken", grant), null, attempt)

    private fun send(origin: String, path: String, body: JSONObject?, bearer: String?, attempt: String?): JSONObject {
        require(path.startsWith("/v1/"))
        val connection = connect(URL(httpsOrigin(origin) + path))
        try {
            connection.apply {
                connectTimeout = 12_000
                readTimeout = 35_000
                instanceFollowRedirects = false
                useCaches = false
                requestMethod = if (body == null) "GET" else "POST"
                setRequestProperty("Accept", "application/json, application/problem+json")
                if (bearer != null) setRequestProperty("Authorization", "Bearer $bearer")
                if (attempt != null) setRequestProperty("X-Rotation-Id", attempt)
                if (body != null) {
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                    doOutput = true
                    val bytes = body.toString().encodeToByteArray()
                    setFixedLengthStreamingMode(bytes.size)
                    outputStream.use { it.write(bytes) }
                }
            }
            val status = connection.responseCode
            if (status in 300..399) throw CloudError("origin")
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            if (status !in 200..299) {
                val problem = runCatching { JSONObject(text) }.getOrNull()
                val code = when (status) {
                    401 -> "access.denied"
                    403 -> "access.forbidden"
                    429 -> if (problem?.optString("code") == "password.locked") "password.locked" else "access.rate_limited"
                    else -> problem?.optString("code")?.takeIf { it.isNotBlank() }
                        ?: if (status == 404 && path in accountRoutes) "unsupported" else "server"
                }
                throw CloudError(code, problem)
            }
            if ((path == "/v1/auth/close" && status != 202) ||
                (path == "/v1/auth/cancel-closure" && status != 204)) throw CloudError("network")
            return if (text.isBlank()) JSONObject() else JSONObject(text)
        } catch (_: IOException) {
            throw CloudError("network")
        } finally {
            connection.disconnect()
        }
    }
}
