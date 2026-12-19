package hamrah.protection

import android.app.KeyguardManager
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import androidx.room.Room
import androidx.core.content.edit
import androidx.core.net.toUri
import hamrah.backup.archive
import hamrah.backup.seal
import hamrah.storage.GuestDb
import hamrah.sync.CloudClient
import hamrah.sync.CloudState
import hamrah.sync.SealedStorage
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.TimeUnit

internal const val CLOUD = 410
internal const val BACKUP = 411
internal const val DAY = 86400000L
internal val Context.control get() = getSharedPreferences("private-schedule", Context.MODE_PRIVATE)
internal val Context.lockEnabled get() = control.getBoolean("lock", false)
internal fun CloudState.identity(): String? {
    if (ownerId == null || workspaceId == null || origin.isEmpty()) return null
    val digest = MessageDigest.getInstance("SHA-256").digest("$origin/$ownerId/$workspaceId".encodeToByteArray())
    return android.util.Base64.encodeToString(digest, android.util.Base64.NO_WRAP)
}
internal fun Context.scheduleJob(id: Int) {
    val builder = JobInfo.Builder(id, ComponentName(this, Maintenance::class.java))
        .setPersisted(true).setRequiresBatteryNotLow(true)
    if (id == CLOUD) builder.setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
    val period = if (id == CLOUD) TimeUnit.MINUTES.toMillis(30) else TimeUnit.HOURS.toMillis(6)
    check(requireNotNull(getSystemService(JobScheduler::class.java)).schedule(builder.setPeriodic(period).build())
        == JobScheduler.RESULT_SUCCESS)
}
internal fun Context.enableCloud(state: CloudState) {
    val identity = requireNotNull(state.identity())
    scheduleJob(CLOUD)
    control.edit { putString("cloud", identity).remove("cloudTime") }
}

internal fun Context.stopCloud() {
    control.edit { remove("cloud").remove("cloudTime") }
    getSystemService(JobScheduler::class.java)?.cancel(CLOUD)
}

internal fun due(last: Long, now: Long, interval: Long) =
    interval in listOf(DAY, DAY * 7) && (last == 0L || now - last >= interval)

private val archiveLock = Mutex()
private fun Context.secrets() = SealedStorage(applicationContext, "backup-v1.bin", "hamrah.schedule.v1")
internal suspend fun Context.scheduleBackup(tree: Uri, password: String, period: Long, space: String) {
    require(period in listOf(DAY, DAY * 7) && password.trim().length >= 12 && password.length <= 256)
    require(DocumentsContract.isTreeUri(tree))
    val flags = android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION or android.content.Intent.FLAG_GRANT_WRITE_URI_PERMISSION
    contentResolver.takePersistableUriPermission(tree, flags)
    archiveLock.withLock {
        val secret = JSONObject().put("tree",tree.toString()).put("password",password).put("space",space)
        scheduleJob(BACKUP)
        secrets().write(secret.toString())
        control.edit { putLong("frequency", period).remove("savedAt").putBoolean("deferred",true) }
    }
}
internal suspend fun Context.stopBackup() = archiveLock.withLock {
    control.edit { remove("frequency").remove("savedAt").remove("deferred") }
    getSystemService(JobScheduler::class.java)?.cancel(BACKUP)
    val store = secrets()
    val tree = runCatching { JSONObject(requireNotNull(store.read())).getString("tree").toUri() }.getOrNull()
    store.clear()
    if (tree != null) runCatching {
        contentResolver.releasePersistableUriPermission(tree,
            android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION or android.content.Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
    }
    Unit
}
internal suspend fun Context.backupIfDue(db: GuestDb, foreground: Boolean = false) = archiveLock.withLock {
    val period = control.getLong("frequency",0L)
    if (!due(control.getLong("savedAt",0L),System.currentTimeMillis(),period)) return@withLock
    control.edit { putBoolean("deferred",true) }
    if (!foreground && lockEnabled) return@withLock
    val settings = JSONObject(requireNotNull(secrets().read()))
    val tree = settings.getString("tree").toUri()
    val parent = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
    val snapshot = db.archive()
    check(snapshot.getString("id") == settings.getString("space"))
    val data = seal(snapshot, settings.getString("password"))
    ensureJobActive()
    if (!foreground && lockEnabled) return@withLock
    val name = "hamrah-${snapshot.getString("savedAt").take(10)}-${UUID.randomUUID()}.hmrb"
    val resolver = contentResolver
    val document = requireNotNull(DocumentsContract.createDocument(resolver,parent,"application/octet-stream",name))
    try {
        requireNotNull(resolver.openOutputStream(document, "w")).use { it.write(data) }
        // Verify the exact bytes before advancing the checkpoint, including remote document providers.
        requireNotNull(resolver.openInputStream(document)).use { input ->
            val chunk = ByteArray(16384)
            var pos = 0
            while (pos < data.size) {
                val n = input.read(chunk,0,minOf(chunk.size, data.size-pos))
                check(n > 0)
                for (i in 0 until n) check(chunk[i] == data[pos++])
            }
            check(input.read() == -1)
        }
    } catch (failure: Exception) {
        runCatching { DocumentsContract.deleteDocument(resolver,document) }
        throw failure
    }
    control.edit { putLong("savedAt",System.currentTimeMillis()).putBoolean("deferred",false) }
}

private suspend fun ensureJobActive() = currentCoroutineContext().ensureActive()

class Maintenance : JobService() {
    private val jobs = mutableMapOf<Int, Job>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    override fun onStartJob(params: JobParameters): Boolean {
        val id = params.jobId
        if (lockEnabled || getSystemService(KeyguardManager::class.java)?.isDeviceLocked != false) return false
        if (jobs.containsKey(id)) return false
        jobs[id] = scope.launch(start = CoroutineStart.LAZY) {
            val retry = try {
                withContext(Dispatchers.IO) {
                    val db = Room.databaseBuilder(applicationContext,GuestDb::class.java,"guest.db").build()
                    try {
                        if (id == BACKUP) backupIfDue(db)
                        if (id == CLOUD) {
                            val client = CloudClient(applicationContext,db)
                            val account = client.restore()
                            val identity = account.identity()
                            val job = currentCoroutineContext().job
                            fun authorized() = job.isActive && identity != null &&
                                identity == control.getString("cloud", null) && !lockEnabled &&
                                getSystemService(KeyguardManager::class.java)?.isDeviceLocked == false
                            if (authorized()) {
                                val latest = client.background(account, ::authorized)
                                if (authorized() && latest.identity() == identity)
                                    control.edit { putLong("cloudTime", System.currentTimeMillis()) }
                            }
                        }
                    } finally { db.close() }
                }
                false
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { id == CLOUD }
            jobs.remove(id)
            jobFinished(params, retry)
        }
        jobs.getValue(id).start()
        return true
    }
    override fun onStopJob(params: JobParameters): Boolean {
        jobs.remove(params.jobId)?.cancel()
        return !lockEnabled
    }
    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }
}
