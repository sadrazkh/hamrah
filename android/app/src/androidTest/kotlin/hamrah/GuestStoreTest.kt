package hamrah

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.assistant.suggest
import hamrah.confirmation.Choice
import hamrah.confirmation.Review
import hamrah.storage.GuestDb
import hamrah.storage.GuestStore
import hamrah.storage.Outcome
import hamrah.finance.Policy
import java.time.ZonedDateTime
import java.util.UUID
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class GuestStoreTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val name = "guest-test-" + UUID.randomUUID() + ".db"
    private lateinit var db: GuestDb
    private lateinit var store: GuestStore
    private val sample = suggest("۲۵۰ برای قهوه دادم، فردا ساعت ۹ با سارا تماس بگیرم",
        ZonedDateTime.parse("2026-12-17T14:10:00+03:30[Asia/Tehran]"))

    @Before fun connect() {
        db = Room.databaseBuilder(context, GuestDb::class.java, name).build()
        store = GuestStore(db)
    }

    @After fun cleanup() {
        db.close()
        context.deleteDatabase(name)
    }

    @Test fun splitTaskReopenAndRepeat() = runBlocking {
        store.home()
        val originalId = db.guest().workspace()!!.id
        assertEquals(7, UUID.fromString(originalId).version())
        val draft = Review(store.open(sample), 1, sample)
        assertEquals(Outcome.SAVED, store.confirm(draft, Choice.TASK, false))
        db.close()
        connect()
        val second = store.home()
        assertEquals(originalId, db.guest().workspace()!!.id)
        assertTrue(second.purchases.isEmpty())
        assertEquals("2026-12-18", second.tasks.single().day)
        val pending = second.drafts.single()
        assertFalse(pending.capture.taskOpen)
        val edited = pending.copy(capture = pending.capture.copy(amount = 2500000L))
        assertEquals(Outcome.WARNING, store.confirm(edited, Choice.EXPENSE, false))
        assertEquals(Outcome.SAVED, store.confirm(edited, Choice.EXPENSE, true))
        assertEquals(Outcome.STALE, store.confirm(edited, Choice.EXPENSE, true))
        db.close()
        connect()
        val home = store.home()
        assertTrue(home.drafts.isEmpty())
        assertEquals(1, home.tasks.size)
        assertEquals(2500000L, home.purchases.single().amountIrr)
        assertEquals(2, db.guest().useCount(draft.id))
        val lines = db.guest().postings()
        assertEquals(setOf("DEBIT", "CREDIT"), lines.map { it.side }.toSet())
        assertEquals(2, lines.size)
        assertTrue(lines.all { it.amountIrr == 2500000L })
    }

    @Test fun failSecondLineAndFailOccurrence() = runBlocking {
        store.home()
        val c = sample.copy(amount = 2500000L)
        val draft = Review(store.open(c), 1, c)
        val sql = db.openHelper.writableDatabase
        for (target in listOf("posting WHEN NEW.side = 'CREDIT'", "occurrence")) {
            sql.execSQL("CREATE TRIGGER test_failure BEFORE INSERT ON $target BEGIN SELECT RAISE(ABORT, 'fixture'); END")
            assertTrue(runCatching { store.confirm(draft, Choice.BOTH, true) }.isFailure)
            sql.execSQL("DROP TRIGGER test_failure")
            val result = store.home()
            assertTrue(result.tasks.isEmpty() && result.purchases.isEmpty())
            assertEquals(0, db.guest().useCount(draft.id))
            assertTrue(db.guest().postings().isEmpty())
            assertEquals(draft, result.drafts.single())
        }
        assertEquals(Outcome.SAVED, store.confirm(draft, Choice.BOTH, true))
        assertEquals(1, store.home().tasks.size)
        assertEquals(1, store.home().purchases.size)
    }

    @Test fun changingPolicyInvalidatesEarlierAcknowledgement() = runBlocking {
        val initial = store.home().policy("wallet")
        val c = sample.copy(amount = 2500000L)
        val draft = Review(store.open(c), 1, c)
        assertEquals(Outcome.WARNING, store.confirm(draft, Choice.BOTH, false))
        assertEquals(Outcome.SAVED, store.configure(initial.copy(zeroOpening = true, negative = Policy.BLOCK)))
        assertEquals(Outcome.STALE, store.confirm(draft, Choice.BOTH, true))
        assertEquals(Outcome.BLOCKED, store.confirm(draft, Choice.BOTH, true, 1))
        assertTrue(store.home().tasks.isEmpty())
        assertEquals(Outcome.SAVED, store.confirm(draft, Choice.TASK, false))
        val after = store.home()
        assertEquals(Policy.WARN, after.policy("bank").unknown)
        assertEquals(Outcome.SAVED, store.configure(after.policy("wallet").copy(negative = Policy.ALLOW)))
        assertEquals(Outcome.SAVED, store.confirm(after.drafts.single(), Choice.EXPENSE, false, 2))
        assertEquals(2, db.guest().useCount(draft.id))
    }

    @Test fun correctionPreservesDayAndCannotApplyTwice() = runBlocking {
        store.home()
        val c = sample.copy(amount = 2500000L)
        val draft = Review(store.open(c), 1, c)
        assertEquals(Outcome.SAVED, store.confirm(draft, Choice.BOTH, true))
        val original = store.home().purchases.single()
        assertEquals(Outcome.WARNING, store.correct(original, 2800000L, 1, false))
        assertEquals(Outcome.SAVED, store.correct(original, 2800000L, 1, true))
        assertEquals(Outcome.STALE, store.correct(original, 2800000L, 1, true))
        val updated = store.home().purchases.single()
        assertEquals("2026-12-17", updated.businessDate)
        assertEquals(2800000L, updated.amountIrr)
        assertEquals(3, db.guest().entries().size)
        val postings = db.guest().postings()
        assertEquals(6, postings.size)
        assertEquals(2800000L, postings.filter { it.account == "asset/wallet" }
            .sumOf { if (it.side == "CREDIT") it.amountIrr else -it.amountIrr })
    }
}
