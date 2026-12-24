package hamrah.backup

import android.content.Context
import androidx.room.withTransaction
import hamrah.protection.control
import hamrah.protection.setGuestAlerts
import hamrah.protection.stopBackup
import hamrah.storage.GuestDb
import hamrah.sync.CloudStorage
import hamrah.sync.SealedStorage
import java.io.File
import kotlinx.coroutines.CancellationException
import org.json.JSONObject

private const val FILE = "safety-v1.bin"

/** Deletes every guest record on this device. The signed-in account and its cloud data live in another file. */
internal suspend fun GuestDb.wipe() = withTransaction {
    val dao = guest()
    dao.clearPostings()
    dao.clearEntries()
    dao.clearOccurrences()
    dao.clearTasks()
    dao.clearDues()
    dao.clearProjects()
    dao.clearDrafts()
    dao.clearUses()
    dao.clearPolicies()
    dao.clearWritings()
    dao.clearRoutines()
    dao.clearWorkspace()
}

/**
 * The guest data from before the last replacement, encrypted with a key that never leaves the device. There is one copy
 * at a time, and only a later replacement, the person or a complete erase removes it.
 */
internal class SafetyCopy(private val storage: CloudStorage, private val delete: () -> Unit) {
    private constructor(context: Context, sealed: SealedStorage) :
        this(sealed, { if (File(context.noBackupFilesDir, FILE).exists()) sealed.clear() })
    constructor(context: Context) : this(context.applicationContext,
        SealedStorage(context.applicationContext, FILE, "hamrah.safety.v1"))

    fun read(): RestorePlan? = storage.read()?.let { RestorePlan.parse(JSONObject(it)) }

    fun clear() = delete()

    /**
     * Writing the copy is the last step before the commit. A failure in any step rolls the database back and leaves the
     * previous copy in place, so the current records are never gone without a copy of them. Returns true when the data
     * belongs to another guest space now, so what was tied to the earlier one has ended.
     */
    suspend fun replace(context: Context, db: GuestDb, plan: RestorePlan): Boolean {
        val other = db.withTransaction {
            val current = db.archive()
            db.wipe()
            plan.install(db)
            storage.write(current.toString())
            current.getString("id") != plan.id
        }
        // The schedule was approved for the earlier space only. The confirmation says that it stops.
        if (other && context.control.contains("frequency")) try { context.stopBackup() }
            catch (e: CancellationException) { throw e }
            catch (_: Exception) { /* The schedule is already off. Only its stored password could not be deleted. */ }
        return other
    }
}

/** Every step can run again, so a failure in the middle is repaired by erasing once more. */
internal suspend fun Context.eraseGuest(db: GuestDb, copy: SafetyCopy) {
    db.wipe()
    copy.clear()
    // The file holds the backup password, so it also goes when only the schedule was already off.
    if (control.contains("frequency") || File(noBackupFilesDir, "backup-v1.bin").exists()) stopBackup()
    setGuestAlerts(db, null)
}
