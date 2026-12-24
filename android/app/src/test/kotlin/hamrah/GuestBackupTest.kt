package hamrah

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.backup.*
import hamrah.storage.*
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

@RunWith(AndroidJUnit4::class)
class GuestBackupTest {
    private val secret = "رمز ساختگی آزمون ۱۲۳"
    private fun database() = Room.inMemoryDatabaseBuilder(
        ApplicationProvider.getApplicationContext<Context>(), GuestDb::class.java).build()

    @Test fun authenticationAndRestore() {
        runBlocking {
            val source = database()
            val destination = database()
            try {
                GuestStore(source).home()
                val task = Task(newId(), "Call", "Asia/Tehran")
                source.guest().addTask(task)
                source.guest().addOccurrence(Occurrence(newId(), task.id, "once", "2027-01-15", null, true))
                val snapshot = source.archive()
                val file = seal(snapshot, secret)
                assertFalse(file.contentEquals(seal(snapshot, secret)))
                assertTrue(runCatching { unseal(file, secret + "X") }.isFailure)
                val broken = file.clone()
                broken[broken.lastIndex] = (broken.last().toInt() xor 1).toByte()
                assertTrue(runCatching { unseal(broken, secret) }.isFailure)
                val plan = RestorePlan.parse(unseal(file, secret))
                assertEquals(1, plan.taskCount)
                assertTrue(destination.guest().tasks().isEmpty())
                plan.install(destination)
                assertTrue(runCatching { plan.install(destination) }.isFailure)
                assertTrue(GuestStore(destination).home().tasks.single().done)
                snapshot.getJSONArray("tasks").put(snapshot.getJSONArray("tasks").getJSONObject(0))
                assertTrue(runCatching { RestorePlan.parse(snapshot) }.isFailure)
            } finally { source.close(); destination.close() }
        }
    }

    @Test fun plansSurviveCorrectionsAndRejectBrokenLinks() = runBlocking {
        val db = database()
        val target = database()
        try {
            val store = GuestStore(db)
            store.home()
            store.schedule(DuePlan("Rent", DueKind.RENT, 750, "2028-01-31", 3, false))
            val slots = store.home().dues
            assertEquals(Outcome.SAVED, store.settle(slots.first(), paymentDay(), "bank", 0, true))
            assertEquals(Outcome.SAVED, store.cancelDue(slots[1]))
            val home = store.home()
            assertEquals(Outcome.SAVED, store.correct(home.purchases.single(), 900, home.policy("bank").version, true))
            val archive = db.archive()
            val bytes = seal(archive, secret)
            assertEquals("HMRB4", bytes.copyOfRange(0, 5).decodeToString())
            assertTrue(runCatching { unseal(bytes.clone().apply { this[4] = 57 }, secret) }.isFailure)
            val paid = archive.getJSONArray("dues").getJSONObject(2)
            for ((field, value) in listOf("paymentId" to newId(), "paymentId" to store.home().purchases.single().id,
                "id" to slots[1].id, "state" to "open", "number" to 3)) {
                val bad = JSONObject(archive.toString())
                bad.getJSONArray("dues").getJSONObject(2).put(field, value)
                assertTrue(runCatching { RestorePlan.parse(bad).install(target) }.isFailure)
            }
            assertEquals(home.purchases.single().id, paid.getString("paymentId"))
            assertNull(target.guest().workspace())
            RestorePlan.parse(unseal(bytes, secret)).install(target)
            assertEquals(db.guest().dues(), target.guest().dues())
            assertEquals(900L, GuestStore(target).home().purchases.single().amountIrr)
        } finally { db.close(); target.close() }
    }

    @Test fun projectsAreAtomicAndGuestOnly() = runBlocking {
        val ctx = ApplicationProvider.getApplicationContext<Context>()
        val name = "projects-" + newId() + ".db"
        fun open() = Room.databaseBuilder(ctx, GuestDb::class.java, name).build()
        val source = database()
        val target = open()
        try {
            GuestStore(source).home()
            val task = Task(newId(), "Read", "Asia/Tehran")
            source.guest().addTask(task)
            source.guest().addOccurrence(Occurrence(newId(), task.id, "once", "2028-02-29", null, false))
            val snapshot = source.archive()
            val project = JSONObject("""
                {"id":"${newId()}","title":"Study","archived":true,"start":null,"deadline":"2028-02-29",
                 "taskIds":["${task.id}"],"goals":[{"id":"${newId()}","title":"Book","unit":"page",
                 "target":"50","source":"manual","due":null,"history":[
                 {"id":"${newId()}","amount":"2","day":"2027-01-30","sequence":1},
                 {"id":"${newId()}","amount":"3","day":"2027-01-29","sequence":2}]}]}
            """)
            snapshot.put("projects", org.json.JSONArray().put(project))
            for (change in listOf<(JSONObject) -> Unit>(
                { it.put("id", task.id) },
                { it.put("deadline", "2027-02-29") },
                { it.put("session", "synthetic") },
                { it.getJSONArray("taskIds").put(newId()) },
                { it.getJSONArray("taskIds").put(task.id) },
                { it.getJSONArray("goals").getJSONObject(0).put("source", "ledger") },
                { it.getJSONArray("goals").getJSONObject(0).put("projectId", newId()) },
                { it.getJSONArray("goals").getJSONObject(0).getJSONArray("history").getJSONObject(1).put("sequence", 1) },
                { it.getJSONArray("goals").getJSONObject(0).getJSONArray("history").getJSONObject(0).put("amount", Long.MAX_VALUE.toString()) }
            )) {
                val bad = JSONObject(snapshot.toString())
                change(bad.getJSONArray("projects").getJSONObject(0))
                assertTrue(runCatching { RestorePlan.parse(bad) }.isFailure)
            }
            val plan = RestorePlan.parse(unseal(seal(snapshot, secret), secret))
            assertEquals(1, plan.projectCount)
            assertNull(target.guest().workspace())
            val db = target.openHelper.writableDatabase
            db.execSQL("CREATE TRIGGER reject_project BEFORE INSERT ON guest_project BEGIN SELECT RAISE(ABORT, 'stop'); END")
            assertTrue(runCatching { plan.install(target) }.isFailure)
            assertNull(target.guest().workspace())
            assertTrue(target.guest().tasks().isEmpty())
            db.execSQL("DROP TRIGGER reject_project")
            plan.install(target)
            target.close()
            val restored = open()
            try {
                assertTrue(runCatching { plan.install(restored) }.isFailure)
                assertEquals(project.toString(), restored.archive().getJSONArray("projects").getJSONObject(0).toString())
            } finally { restored.close() }
        } finally { source.close(); target.close(); ctx.deleteDatabase(name) }
        Unit
    }

    @Test fun portableFile() {
        val path = System.getenv("HAMRAH_BACKUP_TEST")
        assumeTrue(!path.isNullOrBlank())
        val dir = File(requireNotNull(path))
        runBlocking {
            val db = database()
            try {
                val store = GuestStore(db)
                store.home()
                val webFile = File(dir, "web.hmrb").readBytes()
                // Both files follow the exchange table in docs/57-portable-backup.md. web/live/backup.ts writes and reads the other side.
                assertEquals("HMRB7", webFile.copyOfRange(0, 5).decodeToString())
                val received = unseal(webFile, secret)
                RestorePlan.parse(received).install(db)
                val home = store.home()
                // The record that web deleted and the payment behind slot 3 are gone. Slot 3 is open again.
                val rent = home.purchases.single()
                assertEquals(Amendment("اجارهٔ آذر", "2026-12-18", "other", "wallet", 2500000), rent.amendment)
                assertTrue(store.settlesDue(rent.id))
                val salary = home.incomes.single()
                assertEquals(Amendment("حقوق", "2026-12-17", "other", "bank", 6000000), salary.amendment)
                val dues = db.guest().dues().associateBy { it.number }
                assertEquals(setOf(1, 2, 3), dues.keys)
                assertTrue(dues.getValue(2).cancelled)
                assertNull(dues.getValue(3).paymentId)
                assertEquals("10:15", home.tasks.single().time)
                suspend fun change(row: SavedExpense, next: Amendment?) = assertEquals(Outcome.SAVED, store.correct(row, next,
                    listOf("wallet", "bank").associateWith { store.home().policy(it).version }, true))
                change(salary, salary.amendment.copy(amountIrr = 7000000))
                change(rent, rent.amendment.copy(amountIrr = 2500001))
                assertEquals(Outcome.SAVED, store.settle(dues.getValue(3), "2026-12-18", "wallet",
                    store.home().policy("wallet").version, true))
                change(store.home().purchases.single { it.amountIrr == 2499999L }, null)
                assertEquals(dues.getValue(3), db.guest().dues().single { it.number == 3 })
                val archive = db.archive()
                val project = archive.getJSONArray("projects").getJSONObject(0)
                assertEquals(received.getJSONArray("projects").toString(), archive.getJSONArray("projects").toString())
                assertEquals(db.guest().tasks().single().id, project.getJSONArray("taskIds").getString(0))
                assertTrue(project.getBoolean("archived"))
                val routines = archive.getJSONObject("routines")
                val habit = routines.getJSONArray("habits").getJSONObject(0)
                assertEquals("تمرین", habit.getString("title"))
                assertEquals("2027-01-15", habit.getString("anchorDate"))
                assertTrue(habit.getBoolean("hidden"))
                assertEquals("2027-01-17", habit.getJSONArray("days").getString(1))
                val focus = routines.getJSONObject("focus")
                assertEquals("paused", focus.getString("state"))
                assertEquals(120000L, focus.getLong("activeMs"))
                val encoded = seal(archive, secret)
                assertEquals("HMRB7", encoded.copyOfRange(0, 5).decodeToString())
                File(dir, "android.hmrb").writeBytes(encoded)
                assertEquals(28, db.guest().postings().size)
                val bad = JSONObject(archive.toString())
                val rows = bad.getJSONArray("entries")
                for (i in 0 until rows.length()) {
                    val row = rows.getJSONObject(i)
                    if (row.getString("kind") == "reversal") row.put("irr", "321")
                }
                assertTrue(runCatching { RestorePlan.parse(bad) }.isFailure)
            } finally { db.close() }
        }
    }

    @Test fun privateWritingRoundTripKeepsJournalAndChecklist() = runBlocking {
        val source = database()
        val destination = database()
        try {
            GuestStore(source).home()
            val space = requireNotNull(source.guest().workspace()).id
            val journal = PrivateWriting(newId(), "ژورنال", "متن ساختگی", "2027-01-15",
                listOf("تمرین"), listOf(WritingLine("Review", true)), hidden = true)
            source.saveWriting(space, null, journal)
            val updated = journal.copy(body = "Updated synthetic entry")
            source.saveWriting(space, journal, updated)
            assertTrue(runCatching { source.saveWriting(space, journal, null) }.isFailure)
            val file = seal(source.archive(), secret)
            assertEquals("HMRB2", file.copyOfRange(0, 5).decodeToString())
            val restored = RestorePlan.parse(unseal(file, secret))
            assertEquals(1, restored.writingCount)
            restored.install(destination)
            assertEquals(listOf(updated), destination.readWriting())
            val stamp = java.time.format.DateTimeFormatterBuilder().appendInstant(3).toFormatter()
            val trash = updated.copy(trashedAt = stamp.format(java.time.Instant.now()))
            source.saveWriting(space, updated, trash)
            source.saveWriting(space, trash, updated)
            source.saveWriting(space, updated, null)
            assertTrue(source.readWriting().isEmpty())
            assertEquals("HMRB1", seal(source.archive(), secret).copyOfRange(0, 5).decodeToString())
        } finally { source.close(); destination.close() }
    }
}
