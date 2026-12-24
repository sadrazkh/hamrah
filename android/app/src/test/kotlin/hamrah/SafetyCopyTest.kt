package hamrah

import android.Manifest
import android.app.AlarmManager
import android.app.Application
import android.app.job.JobScheduler
import androidx.core.content.edit
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.assistant.suggest
import hamrah.backup.*
import hamrah.confirmation.Choice
import hamrah.confirmation.Review
import hamrah.protection.*
import hamrah.storage.*
import hamrah.sync.CloudStorage
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf

@RunWith(AndroidJUnit4::class)
class SafetyCopyTest {
    private val app = ApplicationProvider.getApplicationContext<Application>()
    private val opened = mutableListOf<GuestDb>()
    private fun database() = Room.inMemoryDatabaseBuilder(app, GuestDb::class.java).build().also { opened += it }
    private class Memory : CloudStorage {
        var data: String? = null
        var full = false
        override fun read() = data
        override fun write(data: String) { check(!full); this.data = data }
    }
    private val memory = Memory()
    private val copy = SafetyCopy(memory) { memory.data = null }

    @After fun close() {
        opened.forEach { it.close() }
        app.control.edit { clear() }
        app.getSystemService(JobScheduler::class.java)?.cancel(BACKUP)
    }

    private suspend fun GuestDb.fill(title: String): GuestStore {
        val store = GuestStore(this)
        store.home()
        val capture = suggest("۱۰۰ هزار تومان ناهار خریدم", ZonedDateTime.parse("2026-12-20T14:00:00+03:30[Asia/Tehran]"))
        assertEquals(Outcome.SAVED, store.confirm(Review(store.open(capture), 1, capture), Choice.EXPENSE, true, 0))
        val task = Task(newId(), title, "Asia/Tehran")
        guest().addTask(task)
        guest().addOccurrence(Occurrence(newId(), task.id, "once", "2030-01-15", "09:00", false))
        store.schedule(DuePlan("Rent", DueKind.RENT, 750, "2030-01-01", 2, false))
        saveWriting(requireNotNull(guest().workspace()).id, null, PrivateWriting(newId(), title = title))
        return store
    }
    private suspend fun GuestDb.plan() = RestorePlan.parse(archive())
    /** Everything a person can see, without the time of the snapshot and the row IDs that a restore renews. */
    private suspend fun GuestDb.state() = archive().apply { remove("savedAt") }.toString()

    @Test fun aFileTakesThePlaceOfTheDataAndTheOldDataCanReturn() = runBlocking {
        val db = database()
        val source = database()
        val store = db.fill("Old")
        source.fill("New")
        val draft = suggest("فردا ساعت ۹ با سارا تماس بگیرم", ZonedDateTime.now(ZoneId.of("Asia/Tehran")))
        store.open(draft)
        val before = db.state()
        val wanted = source.state()
        // The plain restore still refuses and never merges.
        assertTrue(runCatching { source.plan().install(db) }.isFailure)
        assertEquals(before, db.state())

        copy.replace(app, db, source.plan())
        assertEquals(wanted, db.state())
        assertEquals(listOf("New"), store.home().tasks.map { it.title })
        assertTrue(store.home().drafts.isEmpty())
        assertFalse(db.guest().hasUses())
        assertEquals(JSONObject(before).getString("id"), requireNotNull(copy.read()).id)

        // Bringing the copy back keeps the newer data as the next copy.
        copy.replace(app, db, requireNotNull(copy.read()))
        assertEquals(before, db.state())
        assertEquals(JSONObject(wanted).getString("id"), requireNotNull(copy.read()).id)
    }

    @Test fun nothingIsReplacedWithoutASafetyCopy() = runBlocking {
        val db = database()
        val source = database()
        db.fill("Old")
        source.fill("New")
        val before = db.state()
        memory.full = true
        assertTrue(runCatching { copy.replace(app, db, source.plan()) }.isFailure)
        assertEquals(before, db.state())
        assertNull(memory.data)
    }

    @Test fun onlyAnotherSpaceStopsTheScheduledBackup() = runBlocking {
        val db = database()
        val source = database()
        db.fill("Old")
        source.fill("New")
        val jobs = requireNotNull(app.getSystemService(JobScheduler::class.java))
        app.scheduleJob(BACKUP)
        app.control.edit { putLong("frequency", DAY).putString("cloud", "synthetic") }
        copy.replace(app, db, db.plan())
        assertNotNull(jobs.getPendingJob(BACKUP))
        copy.replace(app, db, source.plan())
        assertNull(jobs.getPendingJob(BACKUP))
        assertFalse(app.control.contains("frequency"))
        // The permission for the cloud account is a separate choice.
        assertEquals("synthetic", app.control.getString("cloud", null))
    }

    @Test fun eraseLeavesNothingOfTheGuest() = runBlocking {
        val db = database()
        val store = db.fill("Old")
        store.configure(store.home().policy("bank").copy(zeroOpening = true))
        shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        val alarms = shadowOf(requireNotNull(app.getSystemService(AlarmManager::class.java)))
        app.setGuestAlerts(db, LocalTime.of(9, 0))
        assertEquals(1, alarms.scheduledAlarms.size)
        copy.replace(app, db, db.plan())
        assertNotNull(memory.data)
        app.control.edit { putString("cloud", "synthetic") }

        app.eraseGuest(db, copy)
        assertTrue(db.fresh())
        assertNull(db.guest().workspace())
        db.openHelper.readableDatabase.query("SELECT name FROM sqlite_master WHERE type = 'table'").use { tables ->
            while (tables.moveToNext()) {
                val name = tables.getString(0)
                if (name.startsWith("sqlite_") || name.startsWith("room_") || name == "android_metadata") continue
                db.openHelper.readableDatabase.query("SELECT COUNT(*) FROM `$name`").use {
                    it.moveToFirst()
                    assertEquals(name, 0, it.getInt(0))
                }
            }
        }
        assertNull(memory.data)
        assertTrue(alarms.scheduledAlarms.isEmpty())
        assertFalse(app.control.contains(GUEST_TIME))
        assertEquals("synthetic", app.control.getString("cloud", null))
        app.eraseGuest(db, copy)
    }
}
