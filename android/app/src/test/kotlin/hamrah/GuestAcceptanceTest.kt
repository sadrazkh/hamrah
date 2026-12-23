package hamrah

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.assistant.InputKind
import hamrah.assistant.suggest
import hamrah.confirmation.Choice
import hamrah.confirmation.Review
import hamrah.storage.GuestDb
import hamrah.storage.GuestStore
import hamrah.storage.Outcome
import java.time.OffsetDateTime
import java.time.ZoneId
import java.util.UUID
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class GuestAcceptanceTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val fixture = requireNotNull(javaClass.classLoader?.getResourceAsStream("guest.json"))
        .bufferedReader().use { JSONObject(it.readText()) }
    private val expected = fixture.getJSONObject("expected")
    private val instant = OffsetDateTime.parse(fixture.getString("capturedAt"))
        .atZoneSameInstant(ZoneId.of(fixture.getString("timeZone")))

    private fun exercise(locale: String, choice: Choice) = runBlocking {
        val cases = fixture.getJSONArray("cases")
        val item = (0 until cases.length()).map { cases.getJSONObject(it) }.single { it.getString("locale") == locale }
        val name = "acceptance-${UUID.randomUUID()}.db"
        fun open() = Room.databaseBuilder(context, GuestDb::class.java, name).build()
        val db = open()
        val store = GuestStore(db)
        try {
            store.home()
            val capture = suggest(item.getString("text"), instant)
            assertTrue(capture.taskOpen && capture.expenseOpen)
            assertNull(capture.amount)
            val draft = Review(store.open(capture), 1, capture.copy(amount = expected.getLong("amountIrr")))
            assertEquals(Outcome.WARNING, store.confirm(draft, choice, false))
            assertTrue(store.home().tasks.isEmpty() && store.home().purchases.isEmpty())
            assertEquals(0, db.guest().useCount(draft.id))
            val outcomes = List(2) { async { store.confirm(draft, choice, true) } }.awaitAll()
            assertEquals(1, outcomes.count { it == Outcome.SAVED })
            assertEquals(1, outcomes.count { it == Outcome.STALE })
            if (choice == Choice.EXPENSE) {
                val rest = store.home().drafts.single()
                assertFalse(rest.capture.expenseOpen)
                assertEquals(Outcome.SAVED, store.revise(rest.copy(capture = rest.capture.copy(taskOpen = false))))
            }
            db.close()
            val reopened = open()
            try {
                val home = GuestStore(reopened).home()
                assertTrue(home.drafts.isEmpty())
                assertEquals(expected.getInt("entries"), home.purchases.size)
                val entry = home.purchases.single()
                assertEquals(expected.getString("businessDate"), entry.businessDate)
                assertEquals(expected.getLong("amountIrr"), entry.amountIrr)
                val lines = reopened.guest().postings()
                assertEquals(expected.getInt("postings"), lines.size)
                assertTrue(lines.all { it.entryId == entry.id })
                assertEquals(expected.getLong("debitIrr"), lines.single { it.side == "DEBIT" }.amountIrr)
                assertEquals(expected.getLong("creditIrr"), lines.single { it.side == "CREDIT" }.amountIrr)
                val both = choice == Choice.BOTH
                val count = if (both) expected.getInt("consumedItems") else 1
                assertEquals(count, reopened.guest().useCount(draft.id))
                assertEquals(if (both) expected.getInt("tasks") else 0, home.tasks.size)
                if (both) {
                    val task = home.tasks.single()
                    assertEquals(item.getString("taskTitle"), task.title)
                    assertEquals(expected.getString("dueDate"), task.day)
                    assertEquals(expected.getString("dueTime"), task.time)
                }
                val sql = reopened.openHelper.readableDatabase
                sql.query("SELECT COUNT(DISTINCT operationId) FROM draft_use").use {
                    assertTrue(it.moveToFirst())
                    assertEquals(1, it.getInt(0))
                }
                sql.query("SELECT slotKey, zone FROM occurrence JOIN task ON task.id = occurrence.taskId").use {
                    assertEquals(if (both) expected.getInt("occurrences") else 0, it.count)
                    if (both) {
                        assertTrue(it.moveToFirst())
                        assertEquals("once", it.getString(0))
                        assertEquals(fixture.getString("timeZone"), it.getString(1))
                    }
                }
            } finally { reopened.close() }
        } finally {
            if (db.isOpen) db.close()
            context.deleteDatabase(name)
        }
    }

    @Test fun anExpenseIsSavedOnTheReviewedDay() = runBlocking {
        val db = Room.inMemoryDatabaseBuilder(context, GuestDb::class.java).build()
        try {
            val store = GuestStore(db)
            store.home()
            val yesterday = instant.toLocalDate().minusDays(1).toString()
            val named = suggest("دیروز ۲۰۰ هزار تومان ناهار خریدم", instant)
            assertEquals(yesterday, named.businessDate)
            assertEquals(Outcome.SAVED, store.confirm(Review(store.open(named), 1, named), Choice.EXPENSE, true))
            assertEquals(yesterday, store.home().purchases.single().businessDate)

            // "Every day" names no single day. Nothing is saved until the person enters one.
            val unknown = suggest("هر روز ۵۰ هزار تومان قهوه خریدم", instant, InputKind.EXPENSE)
            assertEquals("", unknown.businessDate)
            val draft = Review(store.open(unknown), 1, unknown)
            val wallet = store.home().policy("wallet").version
            assertThrows(IllegalArgumentException::class.java) {
                runBlocking { store.confirm(draft, Choice.EXPENSE, true, wallet) }
            }
            assertEquals(1, store.home().purchases.size)
            val chosen = draft.copy(capture = unknown.copy(businessDate = "۲۰۲۶-۱۲-۱۰"))
            assertEquals(Outcome.SAVED, store.revise(chosen))
            val latest = store.home().drafts.single()
            assertEquals(Outcome.STALE, store.confirm(chosen, Choice.EXPENSE, true, wallet))
            assertEquals(Outcome.SAVED, store.confirm(latest, Choice.EXPENSE, true, wallet))
            assertTrue(store.home().purchases.any { it.businessDate == "2026-12-10" })
        } finally { db.close() }
    }

    @Test fun persianConfirmationSurvivesReopen() { exercise("fa-IR", Choice.BOTH) }
    @Test fun englishConfirmationSurvivesReopen() { exercise("en", Choice.BOTH) }
    @Test fun expenseSurvivesDismissalOfTask() { exercise("fa-IR", Choice.EXPENSE) }
}
