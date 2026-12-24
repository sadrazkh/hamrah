package hamrah.storage

import androidx.room.ColumnInfo
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Embedded
import androidx.room.Entity
import androidx.room.ForeignKey
import androidx.room.Ignore
import androidx.room.Index
import androidx.room.Insert
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.RoomDatabase
import androidx.room.Update
import androidx.room.Upsert
import hamrah.assistant.Capture
import hamrah.finance.Policy

// This database holds exactly one local guest. A cloud workspace never reuses this file.
@Entity(tableName = "workspace")
data class Workspace(@PrimaryKey val singleton: Int, val id: String)

@Entity(tableName = "wallet_policy")
data class WalletPolicy(
    @PrimaryKey val wallet: String,
    val version: Long = 0,
    val zeroOpening: Boolean = false,
    val unknown: Policy = Policy.WARN,
    val negative: Policy = Policy.WARN,
) {
    /** Money in minus money out. The store fills it when the opening balance is a known zero. */
    @Ignore var net: Long = 0
}

@Entity(tableName = "draft")
data class DraftRow(
    @PrimaryKey val id: String,
    val version: Long,
    @Embedded val data: Capture,
)

@Entity(tableName = "draft_use", primaryKeys = ["draftId", "kind"])
data class Consumption(val draftId: String, val kind: String, val operationId: String, val resultId: String)

@Entity(tableName = "ledger_entry", indices = [Index(value = ["previous", "kind"], unique = true)])
data class Entry(
    @PrimaryKey val id: String, val title: String, val businessDate: String,
    val capturedAt: String, val zone: String, val category: String, val wallet: String,
    val kind: String = "purchase", val previous: String? = null,
    val createdAt: String,
    @ColumnInfo(defaultValue = "0") val income: Boolean = false,
)

@Entity(
    tableName = "posting", primaryKeys = ["entryId", "side"],
    foreignKeys = [ForeignKey(entity = Entry::class, parentColumns = ["id"], childColumns = ["entryId"])]
)
data class Posting(val entryId: String, val side: String, val account: String, val amountIrr: Long)

@Entity(tableName = "task")
data class Task(@PrimaryKey val id: String, val title: String, val zone: String)

@Entity(
    tableName = "occurrence", indices = [Index(value = ["taskId", "slotKey"], unique = true)],
    foreignKeys = [ForeignKey(entity = Task::class, parentColumns = ["id"], childColumns = ["taskId"])]
)
data class Occurrence(
    @PrimaryKey val id: String, val taskId: String, val slotKey: String,
    val day: String, val time: String?, val done: Boolean,
)

data class SavedExpense(
    val id: String, val title: String, val businessDate: String, val wallet: String, val category: String, val amountIrr: Long,
    val income: Boolean = false,
)
data class ScheduledTask(val id: String, val title: String, val day: String, val time: String?, val done: Boolean)

@Entity(tableName = "guest_project")
data class GuestProjectRow(@PrimaryKey val id: String, val workspace: String, val position: Int, val payload: String)

@Dao
interface GuestDao {
    @Query("SELECT * FROM guest_project ORDER BY position")
    suspend fun projects(): List<GuestProjectRow>
    @Insert suspend fun addProjects(rows: List<GuestProjectRow>)
    @Update suspend fun updateProject(row: GuestProjectRow)
    @Query("SELECT EXISTS(SELECT 1 FROM draft_use)") suspend fun hasUses(): Boolean
    @Query("SELECT * FROM routines WHERE workspace = :workspace") suspend fun routines(workspace: String): RoutineRow?
    @Upsert suspend fun upsertRoutines(row: RoutineRow)
    @Query("SELECT * FROM writing ORDER BY id DESC") suspend fun writings(): List<WritingRow>
    @Upsert suspend fun upsertWriting(row: WritingRow)
    @Query("DELETE FROM writing WHERE id = :id") suspend fun deleteWriting(id: String)
    @Insert suspend fun addDues(rows: List<DueSlot>)
    @Query("SELECT * FROM due_slot ORDER BY paymentId IS NOT NULL, day, id")
    suspend fun dues(): List<DueSlot>
    @Query("SELECT * FROM due_slot WHERE id = :id") suspend fun due(id: String): DueSlot?
    @Update suspend fun updateDue(row: DueSlot)
    @Query("UPDATE due_slot SET cancelled = 1 WHERE id = :id AND paymentId IS NULL AND cancelled = 0")
    suspend fun cancelDue(id: String): Int
    @Query("UPDATE due_slot SET cancelled = 1 WHERE planId = :planId AND paymentId IS NULL AND cancelled = 0")
    suspend fun cancelPending(planId: String): Int

    @Upsert suspend fun upsertPolicy(policy: WalletPolicy)
    @Query("SELECT * FROM wallet_policy WHERE wallet = :id") suspend fun policy(id: String): WalletPolicy?
    @Query("SELECT * FROM wallet_policy") suspend fun policies(): List<WalletPolicy>
    @Insert suspend fun addWorkspace(row: Workspace)
    @Update suspend fun restoreWorkspace(row: Workspace): Int
    @Query("SELECT * FROM workspace WHERE singleton = 1") suspend fun workspace(): Workspace?
    @Insert suspend fun addDraft(row: DraftRow)
    @Query("SELECT * FROM draft WHERE id = :id") suspend fun draft(id: String): DraftRow?
    @Query("SELECT * FROM draft ORDER BY id DESC") suspend fun drafts(): List<DraftRow>
    @Update suspend fun updateDraft(row: DraftRow)
    @Query("DELETE FROM draft WHERE id = :id") suspend fun removeDraft(id: String)
    @Insert suspend fun addUse(row: Consumption)
    @Query("SELECT COUNT(*) FROM draft_use WHERE draftId = :id") suspend fun useCount(id: String): Int
    @Insert suspend fun addEntry(row: Entry)
    @Query("SELECT * FROM ledger_entry WHERE id = :id") suspend fun entry(id: String): Entry?
    @Query("SELECT * FROM ledger_entry") suspend fun entries(): List<Entry>
    @Insert suspend fun addPosting(row: Posting)
    @Query("SELECT * FROM posting") suspend fun postings(): List<Posting>
    @Query("SELECT * FROM posting WHERE account = :account") suspend fun postings(account: String): List<Posting>
    /** Every current expense and income after corrections. */
    @Query("""
        SELECT l.id, l.title, l.businessDate, l.wallet, l.category, p.amountIrr, l.income
        FROM ledger_entry l JOIN posting p ON p.entryId = l.id AND p.side = 'DEBIT'
        WHERE l.kind != 'reversal'
        AND NOT EXISTS (SELECT 1 FROM ledger_entry later WHERE later.previous = l.id)
        ORDER BY l.businessDate DESC, l.id DESC
    """) suspend fun money(): List<SavedExpense>
    @Insert suspend fun addTask(row: Task)
    @Query("SELECT * FROM task ORDER BY id") suspend fun tasks(): List<Task>
    @Query("SELECT * FROM occurrence ORDER BY taskId, id") suspend fun occurrences(): List<Occurrence>
    @Insert suspend fun addOccurrence(row: Occurrence)
    @Query("UPDATE occurrence SET done = :done WHERE id = :id")
    suspend fun mark(id: String, done: Boolean)
    @Query("SELECT * FROM occurrence WHERE id = :id") suspend fun occurrence(id: String): Occurrence?
    @Query("UPDATE occurrence SET day = :day, time = :time WHERE id = :id")
    suspend fun moveOccurrence(id: String, day: String, time: String?)
    @Query("UPDATE task SET title = :title WHERE id = :id") suspend fun renameTask(id: String, title: String)
    @Query("DELETE FROM occurrence WHERE taskId = :taskId") suspend fun deleteOccurrences(taskId: String)
    @Query("DELETE FROM task WHERE id = :id") suspend fun deleteTask(id: String)

    // Only GuestDb.wipe uses these, always together and inside one transaction.
    @Query("DELETE FROM posting") suspend fun clearPostings()
    @Query("DELETE FROM ledger_entry") suspend fun clearEntries()
    @Query("DELETE FROM occurrence") suspend fun clearOccurrences()
    @Query("DELETE FROM task") suspend fun clearTasks()
    @Query("DELETE FROM due_slot") suspend fun clearDues()
    @Query("DELETE FROM guest_project") suspend fun clearProjects()
    @Query("DELETE FROM draft") suspend fun clearDrafts()
    @Query("DELETE FROM draft_use") suspend fun clearUses()
    @Query("DELETE FROM wallet_policy") suspend fun clearPolicies()
    @Query("DELETE FROM writing") suspend fun clearWritings()
    @Query("DELETE FROM routines") suspend fun clearRoutines()
    @Query("DELETE FROM workspace") suspend fun clearWorkspace()

    @Query("""
        SELECT o.id, t.title, o.day, o.time, o.done
        FROM occurrence o JOIN task t ON t.id = o.taskId
        ORDER BY o.done, o.day, o.time IS NULL, o.time, o.id
    """) suspend fun agenda(): List<ScheduledTask>
}

@Database(
    entities = [Workspace::class, WalletPolicy::class, DraftRow::class, Consumption::class, Entry::class,
        Posting::class, Task::class, Occurrence::class, DueSlot::class, WritingRow::class, RoutineRow::class, GuestProjectRow::class],
    autoMigrations = [androidx.room.AutoMigration(from = 1, to = 2), androidx.room.AutoMigration(from = 2, to = 3),
        androidx.room.AutoMigration(from = 3, to = 4), androidx.room.AutoMigration(from = 4, to = 5),
        androidx.room.AutoMigration(from = 5, to = 6), androidx.room.AutoMigration(from = 6, to = 7)],
    version = 7, exportSchema = true
)
abstract class GuestDb : RoomDatabase() {
    abstract fun guest(): GuestDao
}
