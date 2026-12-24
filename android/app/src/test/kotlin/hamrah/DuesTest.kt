package hamrah

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.storage.*
import hamrah.sync.selection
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

    private val fixture = org.json.JSONObject(requireNotNull(javaClass.classLoader?.getResourceAsStream("monthly-dues.json"))
        .bufferedReader().use { it.readText() })
    private fun org.json.JSONArray.strings() = List(length()) { getString(it) }
    private fun org.json.JSONObject.plan(count: Int) = DuePlan("Home", DueKind.RENT, 2500000, getString("first"),
        count, getString("missing") == "skip", optString("calendar") == "persian")
    private fun iso(day: String) = PersianMonths.date(java.time.LocalDate.parse(day))
        .let { "%04d-%02d-%02d".format(java.util.Locale.ROOT, it.year, it.month, it.day) }

    @Test fun sharedCalendarCases() {
        val cases = fixture.getJSONArray("cases")
        for (i in 0 until cases.length()) {
            val case = cases.getJSONObject(i)
            val days = case.getJSONArray("days").strings()
            assertEquals(case.getString("name"), days, case.plan(days.size).days())
            case.optJSONArray("persian")?.let { assertEquals(it.strings(), days.map(::iso)) }
        }
        val rejected = fixture.getJSONArray("rejected")
        // The client type has no third calendar. That case belongs to the wire contract.
        for (i in 0 until rejected.length()) rejected.getJSONObject(i).takeIf { it.getString("calendar") == "persian" }?.let {
            assertTrue(it.getString("name"), it.plan(it.getInt("count")).days().isEmpty())
        }
    }

    @Test fun everyPersianNewYearMatchesTheServerCalendar() {
        val nowruz = fixture.getJSONArray("nowruz").strings()
        assertEquals(301, nowruz.size)
        nowruz.forEachIndexed { i, first ->
            assertEquals("${fixture.getInt("nowruzFrom") + i}-01-01", iso(first))
            if (i + 1 < nowruz.size) assertEquals(nowruz[i + 1], plan.copy(first = first, count = 13, persian = true).days()[12])
        }
        assertEquals("۵ دی ۱۴۰۵", hamrah.ui.dueLabel("2026-12-26", persian = true, fa = true))
        assertEquals("1 Farvardin 1503", hamrah.ui.dueLabel("2124-03-20", persian = true, fa = false))
        assertEquals("2026-12-26", hamrah.ui.dueLabel("2026-12-26", persian = false, fa = true))
    }

    @Test fun guestTransferNamesOnlyThePersianCalendar() = runBlocking {
        suspend fun payload(change: suspend (GuestStore) -> Unit): Map<String, Any?> {
            val db = Room.inMemoryDatabaseBuilder(ApplicationProvider.getApplicationContext<Context>(), GuestDb::class.java).build()
            try {
                val store = GuestStore(db)
                store.home()
                change(store)
                val queue = org.json.JSONObject().put("plans", true).put("tasks", false).put("money", false)
                return db.selection(newId(), newId(), newId(), 0, org.json.JSONObject(), queue, true).rows.single().payload
            } finally { db.close() }
        }
        val legacy = payload { it.schedule(plan) }
        assertEquals(setOf("title", "kind", "amount", "currency", "slots"), legacy.keys)
        val persian = payload {
            it.schedule(plan.copy(first = "2026-12-26", persian = true))
            assertEquals(listOf("2026-12-26", "2027-01-25", "2027-02-24"), it.home().dues.map { slot -> slot.day })
            assertTrue(it.home().purchases.isEmpty())
            assertEquals(Outcome.SAVED, it.cancelDue(it.home().dues[1]))
        }
        assertEquals("persian", persian["calendar"])
        assertTrue(persian["slots"].toString().contains(":2027-01-25:cancelled,"))
        // Fits both rules, so it keeps the released form.
        assertFalse("calendar" in payload { it.schedule(plan.copy(first = "2026-12-26", count = 1, persian = true)) })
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
