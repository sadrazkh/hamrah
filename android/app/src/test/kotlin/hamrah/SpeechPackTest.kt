package hamrah

import hamrah.speech.*
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import java.security.MessageDigest
import java.util.concurrent.CopyOnWriteArrayList
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import kotlin.concurrent.thread
import kotlin.random.Random
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

internal fun sha(bytes: ByteArray) =
    MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

internal fun packSpec(contents: Map<String, ByteArray>, base: String = "https://pack.invalid/q8/") =
    PackSpec("test-pack", base, contents.map { (name, bytes) -> PackFile(name, bytes.size.toLong(), sha(bytes)) })

internal val synthetic = linkedMapOf("tokens.txt" to "سلام 0\n".toByteArray(),
    "joiner.int8.onnx" to Random(1).nextBytes(70_000), "decoder.int8.onnx" to Random(2).nextBytes(1),
    "encoder.int8.onnx" to Random(3).nextBytes(900_000))

internal fun zipOf(entries: List<Pair<String, ByteArray>>): ByteArray = ByteArrayOutputStream().also { out ->
    ZipOutputStream(out).use { zip ->
        for ((name, bytes) in entries) {
            zip.putNextEntry(ZipEntry(name))
            zip.write(bytes)
            zip.closeEntry()
        }
    }
}.toByteArray()

class SpeechPackTest {
    @get:Rule val temp = TemporaryFolder()
    private val servers = mutableListOf<PackServer>()
    @After fun stop() = servers.forEach { it.close() }

    /** Loopback HTTP with byte ranges. [limit] cuts each reply after that many body bytes. */
    private class PackServer(val files: MutableMap<String, ByteArray>) : AutoCloseable {
        private val socket = ServerSocket(0, 50, InetAddress.getLoopbackAddress())
        val requests = CopyOnWriteArrayList<String>()
        @Volatile var limit = Int.MAX_VALUE
        @Volatile var ranges = true
        @Volatile var status: String? = null
        val base = "http://127.0.0.1:${socket.localPort}/q8/"

        init {
            thread(isDaemon = true) {
                while (!socket.isClosed) runCatching {
                    socket.accept().use { client ->
                        val lines = client.getInputStream().bufferedReader().let { reader ->
                            generateSequence { reader.readLine()?.takeIf(String::isNotEmpty) }.toList()
                        }
                        val name = lines[0].split(' ')[1].substringAfterLast('/')
                        val from = lines.firstOrNull { it.startsWith("Range: bytes=") }
                            ?.removePrefix("Range: bytes=")?.removeSuffix("-")?.toInt()?.takeIf { ranges } ?: 0
                        requests += "$name@$from"
                        val body = files.getValue(name)
                        val head = when {
                            status != null -> status!!
                            from > 0 -> "206 Partial Content\r\nContent-Range: bytes $from-${body.size - 1}/${body.size}"
                            else -> "200 OK"
                        }
                        client.getOutputStream().run {
                            write("HTTP/1.1 $head\r\nContent-Length: ${body.size - from}\r\nConnection: close\r\n\r\n".toByteArray())
                            write(body, from, minOf(limit, body.size - from))
                            flush()
                        }
                    }
                }
            }
        }
        override fun close() = socket.close()
    }

    private fun server(files: Map<String, ByteArray> = synthetic) = PackServer(files.toMutableMap()).also { servers += it }
    private fun root() = File(temp.root, "speech")
    private fun reason(block: () -> Unit) = assertThrows(PackException::class.java) { block() }.reason
    private fun fetch(store: PackStore, server: PackServer, blocked: () -> PackError? = { null }, progress: (Long) -> Unit = {}) =
        runBlocking(Dispatchers.IO) { fetchPack(store, HttpPackSource(store.spec), blocked, { }, progress) }

    @Test fun releasePackIsPinned() {
        assertEquals("huggingface.co", NavaNano.host)
        assertTrue(NavaNano.base.startsWith("https://") && "/resolve/ec74c9f56dedba177ec3e685ac945868b60c88d6/" in NavaNano.base)
        assertEquals(72_910_081L, NavaNano.size)
        assertEquals(setOf("encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt"),
            NavaNano.files.map { it.name }.toSet())
        assertTrue(NavaNano.files.all { it.sha256.length == 64 })
    }

    @Test fun downloadsVerifiesAndActivates() {
        val server = server()
        val store = PackStore(root(), packSpec(synthetic, server.base))
        val seen = mutableListOf<Long>()
        assertNull(store.folder)
        fetch(store, server) { seen += it }
        val folder = checkNotNull(store.folder)
        synthetic.forEach { (name, bytes) -> assertArrayEquals(bytes, File(folder, name).readBytes()) }
        assertEquals(store.spec.size, seen.last())
        assertEquals(seen.sorted(), seen)
        assertEquals(listOf("test-pack"), root().list()!!.toList())
        assertEquals(4, server.requests.size)
    }

    @Test fun resumesAfterRepeatedInterruptions() {
        val server = server().apply { limit = 200_000 }
        val store = PackStore(root(), packSpec(synthetic, server.base))
        fetch(store, server)
        assertNotNull(store.folder)
        assertEquals(listOf("encoder.int8.onnx@0", "encoder.int8.onnx@200000", "encoder.int8.onnx@400000",
            "encoder.int8.onnx@600000", "encoder.int8.onnx@800000"), server.requests.filter { it.startsWith("encoder") })
    }

    @Test fun keepsReceivedBytesForALaterStart() {
        val server = server()
        val spec = packSpec(synthetic, server.base)
        var used = 0
        // The connection becomes metered during the large file.
        assertEquals(PackError.METERED, reason {
            fetch(PackStore(root(), spec), server, { PackError.METERED.takeIf { ++used > 5 } })
        })
        val later = PackStore(root(), spec)
        assertNull(later.folder)
        assertTrue(later.saved in 300_000L until spec.size)
        server.requests.clear()
        fetch(later, server)
        assertNotNull(later.folder)
        assertEquals(1, server.requests.size)
        assertTrue(server.requests.single().substringAfter('@').toInt() > 0)
    }

    @Test fun restartsWhenTheServerIgnoresTheRange() {
        val server = server().apply { limit = 500_000 }
        val store = PackStore(root(), packSpec(synthetic, server.base))
        server.ranges = false
        assertEquals(PackError.NETWORK, reason { fetch(store, server) })
        server.limit = Int.MAX_VALUE
        fetch(store, server)
        assertArrayEquals(synthetic["encoder.int8.onnx"], File(store.folder, "encoder.int8.onnx").readBytes())
    }

    @Test fun rejectsAlteredContentAndStartsThatFileAgain() {
        val server = server()
        val good = synthetic.getValue("encoder.int8.onnx")
        server.files["encoder.int8.onnx"] = good.copyOf().also { it[450_000] = (it[450_000] + 1).toByte() }
        val store = PackStore(root(), packSpec(synthetic, server.base))
        assertEquals(PackError.CORRUPT, reason { fetch(store, server) })
        assertNull(store.folder)
        assertEquals(store.spec.size - good.size, store.saved)
        server.files["encoder.int8.onnx"] = good
        fetch(store, server)
        assertNotNull(store.folder)
    }

    @Test fun rejectsAnotherSizeAndFailedReplies() {
        val server = server(synthetic + ("tokens.txt" to ByteArray(5000)))
        val store = PackStore(root(), packSpec(synthetic, server.base))
        assertEquals(PackError.CORRUPT, reason { fetch(store, server) })
        server.requests.clear()
        server.status = "503 Busy"
        assertEquals(PackError.NETWORK, reason { fetch(store, server) })
        assertEquals(4, server.requests.size)
        assertNull(store.folder)
    }

    @Test fun contactsNoServerWithoutPermissionOrSpace() {
        val server = server()
        val spec = packSpec(synthetic, server.base)
        assertEquals(PackError.METERED, reason { fetch(PackStore(root(), spec), server, { PackError.METERED }) })
        assertEquals(PackError.SPACE, reason { fetch(PackStore(root(), spec) { spec.size }, server) })
        assertEquals(emptyList<String>(), server.requests.toList())
        // Bytes that are already here do not need space again.
        assertEquals(PackError.SPACE, reason { PackStore(root(), spec) { SPACE_RESERVE }.requireSpace(1) })
        PackStore(root(), spec) { SPACE_RESERVE + 1 }.requireSpace(1)
    }

    @Test fun cancellationKeepsAPartialFile() = runBlocking {
        val server = server()
        val store = PackStore(root(), packSpec(synthetic, server.base))
        val source = HttpPackSource(store.spec)
        val job = async(Dispatchers.IO) {
            fetchPack(store, source, { null }, { }) { if (it > 300_000) throw CancellationException("stop") }
        }
        assertThrows(CancellationException::class.java) { runBlocking { job.await() } }
        assertNull(store.folder)
        assertTrue(store.saved > 300_000)
    }

    @Test fun installsFromAnArchive() {
        val store = PackStore(root(), packSpec(synthetic))
        val seen = mutableListOf<Long>()
        store.import(ByteArrayInputStream(zipOf(synthetic.toList().reversed())), seen::add)
        assertArrayEquals(synthetic["encoder.int8.onnx"], File(store.folder, "encoder.int8.onnx").readBytes())
        assertEquals(store.spec.size, seen.last())
        store.remove()
        assertNull(store.folder)
        assertEquals(0, root().list()!!.size)
        store.import(ByteArrayInputStream(zipOf(listOf("q8/" to ByteArray(0)) + synthetic.map { "q8/" + it.key to it.value })), {})
        assertNotNull(store.folder)
    }

    @Test fun archiveNamesNeverChooseAPath() {
        val store = PackStore(root(), packSpec(synthetic))
        val files = synthetic.toList()
        val hostile = listOf("../tokens.txt", "/tokens.txt", "..\\tokens.txt", "q8/../../tokens.txt", "other/tokens.txt",
            "C:/tokens.txt", "q8/q8/tokens.txt", "TOKENS.TXT", "extra.txt")
        for (name in hostile) {
            assertEquals(name, PackError.ARCHIVE, reason { store.import(ByteArrayInputStream(zipOf(files + (name to files[0].second))), {}) })
            assertEquals(name, PackError.ARCHIVE, reason { store.import(ByteArrayInputStream(zipOf(listOf(name to files[0].second) + files.drop(1))), {}) })
        }
        assertNull(store.folder)
        assertEquals(0, root().list()!!.size)
        assertEquals(listOf("speech"), temp.root.list()!!.toList())
    }

    @Test fun archiveMustBeCompleteAndExact() {
        val store = PackStore(root(), packSpec(synthetic))
        val files = synthetic.toList()
        fun with(name: String, bytes: ByteArray) = zipOf(files.map { if (it.first == name) name to bytes else it })
        // A small archive can expand to far more than the declared size of the file.
        assertEquals(PackError.CORRUPT, reason { store.import(ByteArrayInputStream(with("tokens.txt", ByteArray(20_000_000))), {}) })
        val altered = synthetic.getValue("joiner.int8.onnx").copyOf().also { it[5] = (it[5] + 1).toByte() }
        assertEquals(PackError.CORRUPT, reason { store.import(ByteArrayInputStream(with("joiner.int8.onnx", altered)), {}) })
        assertEquals(PackError.CORRUPT, reason { store.import(ByteArrayInputStream(with("tokens.txt", ByteArray(1))), {}) })
        assertEquals(PackError.ARCHIVE, reason { store.import(ByteArrayInputStream(zipOf(files.drop(1))), {}) })
        assertEquals(PackError.ARCHIVE, reason { store.import(ByteArrayInputStream(zipOf(emptyList())), {}) })
        assertEquals(PackError.ARCHIVE, reason { store.import(ByteArrayInputStream("not a zip".toByteArray()), {}) })
        val whole = zipOf(files)
        assertEquals(PackError.ARCHIVE, reason { store.import(ByteArrayInputStream(whole.copyOf(whole.size / 2)), {}) })
        assertEquals(PackError.SPACE, reason { PackStore(root(), store.spec) { 1000 }.import(ByteArrayInputStream(whole), {}) })
        assertNull(store.folder)
    }

    @Test fun failedArchiveKeepsAnInterruptedDownload() {
        val server = server().apply { limit = 100_000; ranges = false }
        val store = PackStore(root(), packSpec(synthetic, server.base))
        assertEquals(PackError.NETWORK, reason { fetch(store, server) })
        val saved = store.saved
        assertTrue(saved > 0)
        assertEquals(PackError.ARCHIVE, reason { store.import(ByteArrayInputStream(ByteArray(10)), {}) })
        assertEquals(saved, store.saved)
        store.import(ByteArrayInputStream(zipOf(synthetic.toList())), {})
        assertEquals(0L, store.saved)
    }

    @Test fun damagedPackIsNotUsed() {
        val store = PackStore(root(), packSpec(synthetic))
        store.import(ByteArrayInputStream(zipOf(synthetic.toList())), {})
        File(store.folder, "encoder.int8.onnx").writeBytes(ByteArray(10))
        assertNull(store.folder)
        store.import(ByteArrayInputStream(zipOf(synthetic.toList())), {})
        assertNotNull(store.folder)
    }
}
