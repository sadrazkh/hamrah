package hamrah

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.storage.*
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class DuesTest {
    private val plan = DuePlan("Rent", DueKind.RENT, 1500, "2028-01-31", 3, false)

    @Test fun upgradeFromGuestV1() = runBlocking {
        val ctx = ApplicationProvider.getApplicationContext<Context>()
        val name = "upgrade-" + java.util.UUID.randomUUID() + ".db"
        val schema = requireNotNull(javaClass.classLoader?.getResourceAsStream("hamrah.storage.GuestDb/1.json"))
            .bufferedReader().use { org.json.JSONObject(it.readText()).getJSONObject("database") }
        try {
            ctx.openOrCreateDatabase(name, Context.MODE_PRIVATE, null).use { sql ->
                val tables = schema.getJSONArray("entities")
                for (i in 0 until tables.length()) {
                    val table = tables.getJSONObject(i)
                    fun execute(row: org.json.JSONObject) =
                        sql.execSQL(row.getString("createSql").replace("\${TABLE_NAME}", table.getString("tableName")))
                    execute(table)
                    val indexes = table.optJSONArray("indices") ?: continue
                    for (j in 0 until indexes.length()) execute(indexes.getJSONObject(j))
                }
                val setup = schema.getJSONArray("setupQueries")
                for (i in 0 until setup.length()) sql.execSQL(setup.getString(i))
                sql.execSQL("INSERT INTO workspace (singleton, id) VALUES (1, 'original')")
                sql.version = 1
            }
            val db = Room.databaseBuilder(ctx, GuestDb::class.java, name).build()
            try {
                assertEquals("original", db.guest().workspace()?.id)
                val store = GuestStore(db)
                store.schedule(plan)
                assertEquals(3, store.home().dues.size)
            } finally { db.close() }
        } finally { ctx.deleteDatabase(name) }
    }

    @Test fun monthlyAnchors() {
        assertEquals(listOf("2028-01-31", "2028-02-29", "2028-03-31"), plan.days())
        assertEquals(listOf("2028-01-31", "2028-03-31", "2028-05-31"), plan.copy(skip = true).days())
        assertTrue(plan.copy(kind = DueKind.CHECK).days().isEmpty())
        assertTrue(plan.copy(first = "2028-02-30").days().isEmpty())
        assertTrue(plan.copy(count = 121).days().isEmpty())
    }

    @Test fun settlementRequiresConsentAndSurvivesConcurrentRetry() = runBlocking {
        val db = Room.inMemoryDatabaseBuilder(ApplicationProvider.getApplicationContext<Context>(), GuestDb::class.java).build()
        try {
            val store = GuestStore(db)
            store.home()
            store.schedule(plan)
            val slot = store.home().dues.first()
            assertTrue(store.home().purchases.isEmpty())
            val day = paymentDay()
            assertEquals(Outcome.WARNING, store.settle(slot, day, "bank", 0, false))
            assertTrue(store.home().drafts.isEmpty())
            val results = List(2) { async { store.settle(slot, day, "bank", 0, true) } }.awaitAll()
            assertEquals(1, results.count { it == Outcome.SAVED })
            assertEquals(Outcome.STALE, store.settle(slot, day, "wallet", 0, true))
            assertEquals(day, store.home().purchases.single().businessDate)
            assertEquals(2, db.guest().postings().size)
            assertEquals(Outcome.STALE, store.cancelDue(slot))
            assertEquals(Outcome.SAVED, store.cancelDue(store.home().dues[1]))
            assertEquals(1, store.home().purchases.size)
            assertEquals(2, store.home().dues.size)
            val remaining = store.home().dues.first()
            store.schedule(plan)
            assertEquals(Outcome.SAVED, store.cancelDue(remaining, allPending = true))
            assertEquals(3, store.home().dues.count { it.planId != remaining.planId })
            assertEquals(store.home().purchases.single().id,
                store.home().dues.single { it.planId == remaining.planId }.paymentId)
        } finally { db.close() }
    }
}
