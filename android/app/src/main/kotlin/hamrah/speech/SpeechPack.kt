package hamrah.speech

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.URI
import java.security.MessageDigest
import java.util.zip.ZipInputStream

internal data class PackFile(val name: String, val size: Long, val sha256: String)

internal data class PackSpec(val id: String, val base: String, val files: List<PackFile>) {
    val size = files.sumOf { it.size }
    val host: String = URI(base).host
}

/** Persian streaming model. Apache-2.0. The revision is part of the address, so the files cannot change under it. */
internal val NavaNano = PackSpec(
    id = "nava-nano-v1-q8-ec74c9f5",
    base = "https://huggingface.co/Nimruz/Nava-Nano-v1/resolve/ec74c9f56dedba177ec3e685ac945868b60c88d6/q8/",
    files = listOf(
        PackFile("tokens.txt", 29118, "fb632348a1aea97e363b5d525b66edd6f712789fc232ab5b9c02b79514e48fb4"),
        PackFile("joiner.int8.onnx", 1058251, "f13b0cb908e8beddf161ec9f97279459a5856ca218c911e08c3b00e72f504705"),
        PackFile("decoder.int8.onnx", 1333331, "437b56fea3046342df20362a6dfb42cc0b252651c92615d203b03d67142168e8"),
        PackFile("encoder.int8.onnx", 70489381, "bd3109e2884bc24ede4c106a85bdc092c3e9fd9b1283190de17d50f81d1cb356"),
    )
)

internal enum class PackError { NETWORK, METERED, SPACE, CORRUPT, ARCHIVE, STORAGE }
internal class PackException(val reason: PackError, cause: Throwable? = null) : IOException(reason.name, cause)

internal const val SPACE_RESERVE = 50_000_000L
private const val CHUNK = 64 * 1024

/**
 * Pack files on disk. [folder] appears only through one directory rename after every size and checksum matched, so a
 * reader sees a complete pack or none.
 */
internal class PackStore(private val root: File, val spec: PackSpec, private val free: (File) -> Long = File::getUsableSpace) {
    private val active = File(root, spec.id)
    private val partial = File(root, "partial")
    private val incoming = File(root, "import")

    val folder: File? get() = active.takeIf { dir -> spec.files.all { File(dir, it.name).length() == it.size } }

    /** Bytes that an interrupted download can continue from. */
    val saved: Long get() = spec.files.sumOf { File(partial, it.name).length().coerceAtMost(it.size) }

    fun requireSpace(bytes: Long) {
        prepare(root)
        if (free(root) < bytes + SPACE_RESERVE) throw PackException(PackError.SPACE)
    }

    fun saved(file: PackFile): Long {
        prepare(partial)
        val target = File(partial, file.name)
        if (target.length() > file.size) discard(target)
        return target.length()
    }

    /** Writes [input] at [offset] and never past the expected size. [check] runs after each block and may throw. */
    fun append(file: PackFile, offset: Long, input: InputStream, check: (Long) -> Unit) {
        val target = File(partial, file.name)
        FileOutputStream(target, offset > 0).use { output ->
            if (target.length() != offset) throw PackException(PackError.STORAGE)
            var at = offset
            val buffer = ByteArray(CHUNK)
            while (at < file.size) {
                val n = input.read(buffer, 0, minOf(buffer.size.toLong(), file.size - at).toInt())
                if (n < 0) throw PackException(PackError.NETWORK)
                storing { output.write(buffer, 0, n) }
                at += n
                check(at)
            }
            storing { output.fd.sync() }
        }
    }

    /** Deletes a file that does not match, so the next attempt starts it again. */
    fun verify(file: PackFile) {
        val target = File(partial, file.name)
        if (target.length() == file.size && digest(target) == file.sha256) return
        discard(target)
        throw PackException(PackError.CORRUPT)
    }

    fun activate() = activate(partial)

    /** Accepts one archive with exactly the pack files, at the top level or in a folder named q8. */
    fun import(input: InputStream, progress: (Long) -> Unit) {
        requireSpace(spec.size)
        discard(incoming)
        prepare(incoming)
        try {
            val missing = spec.files.associateBy { it.name }.toMutableMap()
            var done = 0L
            try {
                ZipInputStream(input.buffered()).use { zip ->
                    var entries = 0
                    while (true) {
                        val entry = zip.nextEntry ?: break
                        if (++entries > 8) throw PackException(PackError.ARCHIVE)
                        if (entry.isDirectory) {
                            if (entry.name != "q8/") throw PackException(PackError.ARCHIVE)
                            continue
                        }
                        // The archive never chooses a path. Its names only select one of the known files, once.
                        val file = missing.remove(entry.name.removePrefix("q8/")) ?: throw PackException(PackError.ARCHIVE)
                        val sha = MessageDigest.getInstance("SHA-256")
                        FileOutputStream(File(incoming, file.name)).use { output ->
                            var size = 0L
                            val buffer = ByteArray(CHUNK)
                            while (true) {
                                val n = zip.read(buffer)
                                if (n < 0) break
                                size += n
                                if (size > file.size) throw PackException(PackError.CORRUPT)
                                sha.update(buffer, 0, n)
                                storing { output.write(buffer, 0, n) }
                                progress(done + size)
                            }
                            storing { output.fd.sync() }
                            if (size != file.size || sha.hex() != file.sha256) throw PackException(PackError.CORRUPT)
                            done += size
                        }
                    }
                }
            } catch (e: PackException) {
                throw e
            } catch (e: IOException) {
                throw PackException(PackError.ARCHIVE, e)
            } catch (e: IllegalArgumentException) {
                // Entry names that are not valid text.
                throw PackException(PackError.ARCHIVE, e)
            }
            if (missing.isNotEmpty()) throw PackException(PackError.ARCHIVE)
            activate(incoming)
        } finally {
            incoming.deleteRecursively()
        }
    }

    /** Hides the pack first, so an interrupted deletion cannot leave a half pack in use. */
    fun remove() {
        val trash = File(root, "removed")
        trash.deleteRecursively()
        if (active.exists() && !active.renameTo(trash)) throw PackException(PackError.STORAGE)
        root.listFiles()?.forEach { it.deleteRecursively() }
    }

    private fun activate(source: File) {
        if (active.exists()) discard(active)
        if (!source.renameTo(active) || folder == null) throw PackException(PackError.STORAGE)
        // Only the active pack stays, including after an update to another model.
        root.listFiles()?.filter { it != active }?.forEach { it.deleteRecursively() }
    }

    private fun prepare(dir: File) {
        if (!dir.isDirectory && !dir.mkdirs()) throw PackException(PackError.STORAGE)
    }

    private fun discard(file: File) {
        if (!file.deleteRecursively()) throw PackException(PackError.STORAGE)
    }

    private inline fun storing(write: () -> Unit) = try { write() } catch (e: IOException) {
        throw PackException(if (free(root) < CHUNK) PackError.SPACE else PackError.STORAGE, e)
    }

    private fun digest(file: File): String {
        val sha = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(CHUNK)
            while (true) {
                val n = input.read(buffer)
                if (n < 0) return sha.hex()
                sha.update(buffer, 0, n)
            }
        }
    }

    private fun MessageDigest.hex() = digest().joinToString("") { "%02x".format(java.util.Locale.ROOT, it) }
}
