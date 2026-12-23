package hamrah

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import hamrah.assistant.InputKind
import hamrah.assistant.suggest
import hamrah.backup.*
import hamrah.confirmation.Choice
import hamrah.confirmation.Review
import hamrah.finance.Check
import hamrah.finance.Policy
import hamrah.storage.*
import hamrah.sync.selection
import hamrah.ui.withTranscript
import java.time.ZonedDateTime
import java.util.UUID
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class IncomeTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val now = ZonedDateTime.parse("2026-12-24T14:00:00+03:30[Asia/Tehran]")
    private val secret = "رمز ساختگی آزمون ۱۲۳"
    private val strict = WalletPolicy("wallet", 0, true, Policy.BLOCK, Policy.BLOCK)
    private fun database() = Room.inMemoryDatabaseBuilder(context, GuestDb::class.java).build()

    private suspend fun GuestStore.say(message: String, acknowledged: Boolean = false, kind: InputKind = InputKind.AUTO): Outcome {
        val capture = suggest(message, now, kind)
        val version = home().policy(capture.wallet).version
        val draft = Review(open(capture), 1, capture)
        return confirm(draft, Choice.EXPENSE, acknowledged, version).also {
            if (it != Outcome.SAVED) assertEquals(Outcome.SAVED,
                revise(draft.copy(capture = capture.copy(expenseOpen = false, taskOpen = false))))
        }
    }
    private suspend fun GuestStore.fix(row: SavedExpense, amount: Long, acknowledged: Boolean = false) =
        correct(row, amount, home().policy(row.wallet).version, acknowledged)

    @Test fun incomeDebitsTheWalletAndNeedsNoBalanceDecision() = runBlocking {
        val db = database()
        try {
            val store = GuestStore(db)
            store.home()
            assertEquals(Outcome.SAVED, store.configure(strict))
            assertEquals(Outcome.BLOCKED, store.say("۱۰۰ هزار تومان ناهار خریدم", true))
            assertEquals(Outcome.SAVED, store.say("علی بهم ۵۰۰ هزار تومان داد"))
            assertEquals(setOf(Triple("DEBIT", "asset/wallet", 5000000L), Triple("CREDIT", "income/other", 5000000L)),
                db.guest().postings().map { Triple(it.side, it.account, it.amountIrr) }.toSet())
            assertTrue(db.guest().entries().single().income)
            val home = store.home()
            assertTrue(home.purchases.isEmpty())
            assertEquals(5000000L, home.incomes.single().amountIrr)
            assertEquals(5000000L, home.policy("wallet").net)

            // The received money can be spent, but not more than it.
            assertEquals(Outcome.SAVED, store.say("۴۰۰ هزار تومان ناهار خریدم"))
            assertEquals(Outcome.BLOCKED, store.say("۲۰۰ هزار تومان ناهار خریدم", true))
            assertEquals(4000000L, store.home().purchases.single().amountIrr)
        } finally { db.close() }
    }

    @Test fun correctionReversesTheSamePostingsAndProtectsSpentMoney() = runBlocking {
        val db = database()
        try {
            val store = GuestStore(db)
            store.home()
            store.configure(strict)
            store.say("علی بهم ۵۰۰ هزار تومان داد")
            store.say("۴۰۰ هزار تومان ناهار خریدم")
            val original = store.home().incomes.single()
            assertEquals(Outcome.BLOCKED, store.fix(original, 3999999, true))
            assertEquals(Outcome.SAVED, store.fix(original, 4000000))
            assertEquals(Outcome.STALE, store.fix(original, 6000000, true))
            val reversal = db.guest().entries().single { it.kind == "reversal" }
            assertTrue(reversal.income)
            assertEquals(setOf("DEBIT" to "income/other", "CREDIT" to "asset/wallet"),
                db.guest().postings().filter { it.entryId == reversal.id }.map { it.side to it.account }.toSet())
            assertEquals(0L, store.home().policy("wallet").net)
            assertEquals(Outcome.SAVED, store.fix(store.home().incomes.single(), 9000000))
            // An expense may grow into the money that remains.
            assertEquals(Outcome.BLOCKED, store.fix(store.home().purchases.single(), 9000001, true))
            assertEquals(Outcome.SAVED, store.fix(store.home().purchases.single(), 9000000))
            assertEquals(0L, store.home().policy("wallet").net)
        } finally { db.close() }
    }

    @Test fun balanceStaysInRangeForExtremeAmounts() = runBlocking {
        val db = database()
        try {
            val store = GuestStore(db)
            store.home()
            store.configure(strict)
            val capture = suggest("یه چیزی فروختم", now)
            assertTrue(capture.income && capture.amount == null)
            repeat(2) {
                val draft = capture.copy(amount = Long.MAX_VALUE)
                assertEquals(Outcome.SAVED, store.confirm(Review(store.open(capture), 1, draft), Choice.EXPENSE, false,
                    store.home().policy("wallet").version))
            }
            assertEquals(Long.MAX_VALUE, store.home().policy("wallet").net)
            assertEquals(Outcome.SAVED, store.say("۴۰۰ هزار تومان ناهار خریدم"))
            assertEquals(Check.OK, store.home().policy("wallet").guard(store.home().purchases.single(), 5000000))
        } finally { db.close() }
    }

    @Test fun thePersonCanChangeTheTypeBeforeSaving() = runBlocking {
        val db = database()
        try {
            val store = GuestStore(db)
            store.home()
            val guess = suggest("۵۰ هزار تومان ناهار", now)
            assertFalse(guess.income)
            val draft = Review(store.open(guess), 1, guess.copy(income = true, category = "other"))
            assertEquals(Outcome.SAVED, store.confirm(draft, Choice.EXPENSE, false))
            assertEquals(500000L, store.home().incomes.single().amountIrr)
            assertEquals(Outcome.SAVED, store.say("۲ میلیون تومان کارت به کارت کردم", kind = InputKind.INCOME))
            assertEquals(2, store.home().incomes.size)
        } finally { db.close() }
    }

    /** The recognizer only fills the message box. Spoken and typed text use the same review. */
    @Test fun spokenIncomeReachesTheSameReview() {
        for (text in listOf("امروز علی بهم ۵۰۰ هزار تومان داد", "I sold my bike yesterday for 3 million tomans")) {
            val typed = suggest(text, now)
            assertTrue(typed.income && typed.expenseOpen && typed.amount != null)
            assertEquals(typed, suggest(requireNotNull(withTranscript("", " $text ")), now))
        }
        val both = suggest(requireNotNull(withTranscript("علی بهم ۵۰۰ هزار تومان داد،", "فردا ساعت ۹ با سارا تماس بگیرم")), now)
        assertTrue(both.income && both.expenseOpen && both.taskOpen)
    }

    @Test fun upgradeKeepsExpensesAndDrafts() = runBlocking {
        val name = "income-${UUID.randomUUID()}.db"
        val schema = requireNotNull(javaClass.classLoader?.getResourceAsStream("hamrah.storage.GuestDb/6.json"))
            .bufferedReader().use { JSONObject(it.readText()).getJSONObject("database") }
        val entry = newId()
        val draft = newId()
        try {
            context.openOrCreateDatabase(name, Context.MODE_PRIVATE, null).use { sql ->
                val tables = schema.getJSONArray("entities")
                for (i in 0 until tables.length()) {
                    val table = tables.getJSONObject(i)
                    fun execute(row: JSONObject) =
                        sql.execSQL(row.getString("createSql").replace("\${TABLE_NAME}", table.getString("tableName")))
                    execute(table)
                    val indexes = table.optJSONArray("indices") ?: continue
                    for (j in 0 until indexes.length()) execute(indexes.getJSONObject(j))
                }
                val setup = schema.getJSONArray("setupQueries")
                for (i in 0 until setup.length()) sql.execSQL(setup.getString(i))
                sql.execSQL("INSERT INTO workspace (singleton, id) VALUES (1, '${newId()}')")
                sql.execSQL("INSERT INTO ledger_entry (id, title, businessDate, capturedAt, zone, category, wallet, kind, previous, createdAt) " +
                    "VALUES ('$entry', 'ناهار', '2026-12-20', '2026-12-20T09:00:00Z', 'Asia/Tehran', 'food', 'bank', 'purchase', NULL, '2026-12-20T09:01:00Z')")
                sql.execSQL("INSERT INTO posting (entryId, side, account, amountIrr) VALUES ('$entry', 'DEBIT', 'expense/food', 700000), ('$entry', 'CREDIT', 'asset/bank', 700000)")
                sql.execSQL("INSERT INTO draft (id, version, text, capturedAt, zone, businessDate, expenseOpen, expenseTitle, amount, suggestedNumber, wallet, category, taskOpen, taskTitle, dueDate, dueTime) " +
                    "VALUES ('$draft', 3, 'قهوه', '2026-12-20T09:00:00Z', 'Asia/Tehran', '2026-12-20', 1, 'قهوه', NULL, '250', 'wallet', 'food', 0, '', '', '')")
                sql.version = 6
            }
            val db = Room.databaseBuilder(context, GuestDb::class.java, name).build()
            try {
                val home = GuestStore(db).home()
                assertEquals(entry, home.purchases.single().id)
                assertFalse(home.purchases.single().income)
                assertTrue(home.incomes.isEmpty())
                assertEquals(3L, home.drafts.single().version)
                assertFalse(home.drafts.single().capture.income)
                assertEquals("HMRB1", seal(db.archive(), secret).copyOfRange(0, 5).decodeToString())
            } finally { db.close() }
        } finally { context.deleteDatabase(name) }
        Unit
    }

    @Test fun anArchiveWithIncomeNeedsAVersion6Reader() = runBlocking {
        val source = database()
        val target = database()
        try {
            val store = GuestStore(source)
            store.home()
            store.configure(strict)
            store.say("علی بهم ۵۰۰ هزار تومان داد")
            store.fix(store.home().incomes.single(), 6000000)
            store.say("۱۰۰ هزار تومان ناهار خریدم")
            val archive = source.archive()
            val file = seal(archive, secret)
            assertEquals("HMRB6", file.copyOfRange(0, 5).decodeToString())
            // The payload cannot be opened under an older header, so an older app refuses the whole file.
            assertTrue(runCatching { unseal(file.clone().apply { this[4] = '1'.code.toByte() }, secret) }.isFailure)
            val plan = RestorePlan.parse(unseal(file, secret))
            assertEquals(1, plan.purchases)
            assertEquals(1, plan.incomes)
            plan.install(target)
            val home = GuestStore(target).home()
            assertEquals(6000000L, home.incomes.single().amountIrr)
            assertEquals(5000000L, home.policy("wallet").net)
            assertEquals(source.guest().postings().toSet(), target.guest().postings().toSet())

            fun rows(copy: JSONObject) = copy.getJSONArray("entries").let { list -> List(list.length()) { list.getJSONObject(it) } }
            val changes = listOf<(List<JSONObject>) -> Unit>(
                { list -> list.first { it.getString("kind") == "reversal" }.remove("income") },
                { list -> list.first { it.getString("kind") == "purchase" && it.has("income") }.remove("income") },
                { list -> list.filter { it.has("income") }.forEach { it.put("category", "food") } },
                { list -> list.first { !it.has("income") }.put("income", false) },
                { list -> list.first { !it.has("income") }.put("income", "true") },
            )
            for ((i, change) in changes.withIndex()) {
                val bad = JSONObject(archive.toString())
                change(rows(bad))
                assertTrue("change $i", runCatching { RestorePlan.parse(bad) }.isFailure)
            }
        } finally { source.close(); target.close() }
    }

    @Test fun incomeMovesToTheCloudAsIncome() = runBlocking {
        val db = database()
        try {
            val store = GuestStore(db)
            store.say("علی بهم ۵۰۰ هزار تومان داد")
            store.say("۱۰۰ هزار تومان ناهار خریدم", true)
            val rows = db.selection(newId(), newId(), newId(), 0, JSONObject(),
                JSONObject().put("tasks", false).put("money", true).put("operations", JSONObject()), true).rows
            val income = rows.single { it.type == "RecordIncome" }
            assertEquals("5000000", income.payload["amount"])
            assertEquals("income", rows.single { it.entityId == income.payload["categoryId"] }.payload["kind"])
            assertEquals("1000000", rows.single { it.type == "RecordExpense" }.payload["amount"])
        } finally { db.close() }
    }
}
