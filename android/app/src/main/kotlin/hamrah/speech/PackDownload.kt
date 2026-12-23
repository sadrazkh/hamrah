package hamrah.speech

import java.io.Closeable
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request

/** An open transfer. [offset] is where the sender really starts, which is zero if it ignored the requested position. */
internal class PackStream(val offset: Long, val input: InputStream, private val source: Closeable) : Closeable by source

internal interface PackSource {
    fun open(file: PackFile, offset: Long): PackStream
    fun cancel()
}

/** Plain GET requests without cookies, account data or app identifiers. */
internal class HttpPackSource(private val spec: PackSpec, private val client: OkHttpClient = OkHttpClient.Builder()
    .followSslRedirects(false)
    .connectTimeout(20, TimeUnit.SECONDS).readTimeout(30, TimeUnit.SECONDS).build()) : PackSource {
    override fun open(file: PackFile, offset: Long): PackStream {
        val request = Request.Builder().url(spec.base.toHttpUrl().resolve(file.name)!!)
            .header("Accept-Encoding", "identity").header("User-Agent", "speech-pack")
        if (offset > 0) request.header("Range", "bytes=$offset-")
        val response = client.newCall(request.build()).execute()
        try {
            val body = response.body ?: throw PackException(PackError.NETWORK)
            val start = when (response.code) {
                200 -> 0L
                206 -> offset.takeIf { response.header("Content-Range") == "bytes $offset-${file.size - 1}/${file.size}" }
                else -> null
            } ?: throw PackException(PackError.NETWORK)
            val length = body.contentLength()
            if (length >= 0 && length != file.size - start) throw PackException(PackError.CORRUPT)
            return PackStream(start, body.byteStream(), response)
        } catch (e: Throwable) {
            response.close()
            throw e
        }
    }

    override fun cancel() = client.dispatcher.cancelAll()
}

private const val RETRIES = 3

/**
 * Downloads what is missing, verifies every file and activates the pack. Finished bytes stay on disk after any failure
 * except a checksum mismatch. [blocked] says why the current network must not be used, or null. Blocking: run on an IO thread.
 */
internal suspend fun fetchPack(store: PackStore, source: PackSource, blocked: () -> PackError?,
                               wait: suspend (Long) -> Unit = { delay(it) }, progress: (Long) -> Unit) {
    val context = currentCoroutineContext()
    store.requireSpace(store.spec.size - store.saved)
    var finished = 0L
    for (file in store.spec.files) {
        var failures = 0
        while (true) {
            val offset = store.saved(file)
            if (offset == file.size) break
            var last = offset
            try {
                context.ensureActive()
                blocked()?.let { throw PackException(it) }
                source.open(file, offset).use { stream ->
                    var checked = stream.offset
                    store.append(file, stream.offset, stream.input) { at ->
                        context.ensureActive()
                        // The phone can move from Wi-Fi to mobile data during a transfer.
                        if (at - checked >= 256 * 1024) {
                            checked = at
                            blocked()?.let { throw PackException(it) }
                        }
                        last = at
                        progress(finished + at)
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: IOException) {
                context.ensureActive()
                val reason = (e as? PackException)?.reason ?: PackError.NETWORK
                if (reason != PackError.NETWORK) throw e as PackException
                failures = if (last > offset) 1 else failures + 1
                if (failures > RETRIES) throw PackException(PackError.NETWORK, e)
                wait(2000L * failures)
            }
        }
        store.verify(file)
        finished += file.size
        progress(finished)
    }
    context.ensureActive()
    store.activate()
}
