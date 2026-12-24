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
import hamrah.storage.newId
import hamrah.sync.selection
import java.time.ZonedDateTime
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class GuestSelectionTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val now = ZonedDateTime.parse("2026-12-24T14:00:00+03:30[Asia/Tehran]")

    private fun guest(vararg messages: String, check: suspend (GuestDb) -> Unit) = runBlocking {
        val db = Room.inMemoryDatabaseBuilder(context, GuestDb::class.java).build()
        try {
            val store = GuestStore(db)
            for (message in messages) {
                val capture = suggest(message, now)
                val version = store.home().policy(capture.wallet).version
                assertEquals(Outcome.SAVED,
                    store.confirm(Review(store.open(capture), 1, capture), Choice.EXPENSE, true, version))
            }
            check(db)
        } finally { db.close() }
    }

    private suspend fun GuestDb.commands() = selection(newId(), newId(), newId(), 0, JSONObject(),
        JSONObject().put("tasks", false).put("money", true).put("operations", JSONObject()), true)

    @Test fun aPurchaseKeepsItsReviewedDayInTheTransfer() =
        guest("دیروز ۲۰۰ هزار تومان ناهار خریدم", "۵۰ هزار تومان تاکسی دادم") { db ->
            val selection = db.commands()
            assertEquals(0, selection.excluded)
            val rows = selection.rows.filter { it.type == "RecordExpense" }.associate { it.payload["amount"] to it.payload["occurredAt"] }
            assertEquals("2026-12-23T12:00:00+03:30", rows["2000000"])
            assertEquals("2026-12-24T14:00:00+03:30", rows["500000"])
        }
}
