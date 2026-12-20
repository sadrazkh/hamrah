package hamrah

import android.content.Context
import android.os.SystemClock
import android.util.Log
import androidx.room.Room
import androidx.room.withTransaction
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.assistant.suggest
import hamrah.confirmation.Choice
import hamrah.confirmation.Review
import hamrah.finance.Voucher
import hamrah.storage.Entry
import hamrah.storage.GuestDb
import hamrah.storage.GuestStore
import hamrah.storage.Occurrence
import hamrah.storage.Outcome
import hamrah.storage.Posting
import hamrah.storage.Task
import java.time.ZonedDateTime
import java.util.UUID
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class LowMemoryWorkspaceTest {
    @Test fun seededWorkspaceRunsFiftyOfflineCommands() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val name = "low-memory-test-${UUID.randomUUID()}.db"
        val db = Room.databaseBuilder(context, GuestDb::class.java, name).build()
        try {
            runWorkload(db)
        } finally {
            db.close()
            context.deleteDatabase(name)
        }
    }

    private suspend fun runWorkload(db: GuestDb) {
        val store = GuestStore(db)
        val dao = db.guest()
        val at = ZonedDateTime.parse("2026-12-17T14:10:00+03:30[Asia/Tehran]")
        val day = at.toLocalDate().toString()
        val zone = at.zone.id
        val timestamp = at.toInstant().toString()
        store.home()
        db.withTransaction {
            repeat(5_000) { i ->
                val id = "seed-expense-$i"
                val irr = (i + 1L) * 10
                val voucher = Voucher.expense("other", "wallet", irr)
                dao.addEntry(Entry(id, "Seed expense $i", day, timestamp, zone, "other", "wallet",
                    createdAt = timestamp))
                for (line in listOf(voucher.debit, voucher.credit)) {
                    dao.addPosting(Posting(id, line.side.name, line.account, line.amount))
                }
            }
            repeat(500) { i ->
                val id = "seed-task-$i"
                dao.addTask(Task(id, "Seed task $i", zone))
                dao.addOccurrence(Occurrence(id, id, day, day, null, false))
            }
        }
        assertEquals(5_000, dao.entries().size)
        assertEquals(10_000, dao.postings().size)
        assertEquals(5_000, store.home().purchases.size)
        assertEquals(500, store.home().tasks.size)

        repeat(50) { index ->
            val fa = index % 2 == 0
            val input = if (fa) "فردا ساعت ۹ با سارا تماس بگیرم" else "Call Sara tomorrow at 9 am."
            val started = SystemClock.elapsedRealtimeNanos()
            val draft = suggest(input, at)
            assertEquals(if (fa) "تماس با سارا" else "Call Sara", draft.taskTitle)
            assertEquals(Outcome.SAVED, store.confirm(Review(store.open(draft), 1, draft), Choice.TASK, false))
            assertEquals(501 + index, store.home().tasks.size)
            val elapsedMs = (SystemClock.elapsedRealtimeNanos() - started).coerceAtLeast(1) / 1_000_000.0
            Log.i("HamrahA3", "offline_command,${index + 1},${if (fa) "fa-IR" else "en"},ok,$elapsedMs")
        }
        val home = store.home()
        assertEquals(5_000, home.purchases.size)
        assertEquals(550, home.tasks.size)
        assertTrue(home.drafts.isEmpty())
    }
}
