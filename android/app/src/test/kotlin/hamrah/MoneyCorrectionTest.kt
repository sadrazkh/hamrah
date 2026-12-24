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
import hamrah.sync.CloudError
import hamrah.sync.selection
import java.time.ZonedDateTime
import javax.crypto.Cipher
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class MoneyCorrectionTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val now = ZonedDateTime.parse("2026-12-20T14:00:00+03:30[Asia/Tehran]")
    private val secret = "رمز ساختگی آزمون ۱۲۳"
    private fun database() = Room.inMemoryDatabaseBuilder(context, GuestDb::class.java).build()

    private suspend fun GuestStore.say(text: String, kind: InputKind = InputKind.AUTO) {
        val capture = suggest(text, now, kind)
        assertEquals(Outcome.SAVED, confirm(Review(open(capture), 1, capture), Choice.EXPENSE, true,
            home().policy(capture.wallet).version))
    }
    private suspend fun GuestStore.amend(row: SavedExpense, next: Amendment, acknowledged: Boolean = false) =
        correct(row, next, home().policies.associate { it.wallet to it.version }.let {
            it + listOf("wallet", "bank").filter { name -> name !in it }.associateWith { 0L }
        }, acknowledged)
    private suspend fun GuestStore.known(wallet: String, negative: Policy = Policy.BLOCK) = assertEquals(Outcome.SAVED,
        configure(home().policy(wallet).copy(zeroOpening = true, unknown = Policy.BLOCK, negative = negative)))
    private fun net(db: GuestDb, wallet: String) = runBlocking { db.guest().postings("asset/$wallet")
        .sumOf { if (it.side == "DEBIT") it.amountIrr else -it.amountIrr } }

    @Test fun everyFieldChangesThroughAReversalAndAReplacement() = runBlocking {
        val db = database()
        try {
            val store = GuestStore(db)
            store.home()
            store.say("۱۰۰ هزار تومان ناهار خریدم")
            val first = store.home().purchases.single()
            val before = db.guest().postings()
            val next = requireNotNull(first.amend(" Taxi ", "۱۴۰۵/۰۹/۲۵", "transport", "bank", 700000))
            assertEquals(Amendment("Taxi", "2026-12-16", "transport", "bank", 700000), next)
            // The new account has an unknown balance, so its rule asks.
            assertEquals(Outcome.WARNING, store.amend(first, next))
            assertEquals(before, db.guest().postings())
            assertEquals(Outcome.SAVED, store.amend(first, next, true))
            assertEquals(next, store.home().purchases.single().amendment)
            assertEquals(Outcome.STALE, store.amend(first, next, true))

            val entries = db.guest().entries()
            val root = entries.single { it.kind == "purchase" }
            val reversal = entries.single { it.kind == "reversal" }
            assertEquals(3, entries.size)
            assertEquals(root.copy(id = reversal.id, kind = "reversal", previous = root.id, createdAt = reversal.createdAt), reversal)
            assertTrue(db.guest().postings().containsAll(before))
            assertEquals(0L, net(db, "wallet"))
            assertEquals(-700000L, net(db, "bank"))
            assertEquals(0L, db.guest().postings().sumOf { if (it.side == "DEBIT") it.amountIrr else -it.amountIrr })
            // Both accounts changed, so an older review of either one is stale.
            assertEquals(listOf(2L, 1L), listOf("wallet", "bank").map { store.home().policy(it).version })
        } finally { db.close() }
        Unit
    }

    @Test fun onlyMoneyThatLeavesAnAccountNeedsItsRule() = runBlocking {
        val db = database()
        try {
            val store = GuestStore(db)
            store.home()
            store.say("علی بهم ۵۰۰ هزار تومان داد")
            store.say("۴۰۰ هزار تومان ناهار خریدم")
            store.known("wallet")
            store.known("bank")
            val expense = store.home().purchases.single()
            val income = store.home().incomes.single()
            assertEquals(1000000L, net(db, "wallet"))
            // Nothing left to spend in the bank, and the received money is already spent.
            assertEquals(Outcome.BLOCKED, store.amend(expense, expense.amendment.copy(wallet = "bank"), true))
            assertEquals(Outcome.BLOCKED, store.amend(income, income.amendment.copy(wallet = "bank"), true))
            assertEquals(Outcome.BLOCKED, store.amend(expense, expense.amendment.copy(amountIrr = 5000010), true))
            assertEquals(Outcome.SAVED, store.amend(expense, expense.amendment.copy(title = "شام", day = "2026-12-01", category = "other")))
            assertEquals(Outcome.SAVED, store.amend(income, income.amendment.copy(title = "واریز علی", day = "2026-12-02")))
            assertEquals(1000000L, net(db, "wallet"))
            assertEquals(Outcome.SAVED, store.configure(store.home().policy("wallet").copy(negative = Policy.WARN)))
            val moved = store.home().incomes.single()
            assertEquals(Outcome.WARNING, store.amend(moved, moved.amendment.copy(wallet = "bank")))
            assertEquals(Outcome.SAVED, store.amend(moved, moved.amendment.copy(wallet = "bank"), true))
            assertEquals(listOf(-4000000L, 5000000L), listOf(net(db, "wallet"), net(db, "bank")))
            // Now the bank can pay the expense without a question.
            val dinner = store.home().purchases.single()
            assertEquals(Outcome.SAVED, store.amend(dinner, dinner.amendment.copy(wallet = "bank")))
            assertEquals(listOf(0L, 1000000L), listOf(net(db, "wallet"), net(db, "bank")))
        } finally { db.close() }
    }

    @Test fun fieldsThatCannotBeStoredAreRefused() = runBlocking {
        val db = database()
        try {
            val store = GuestStore(db)
            store.home()
            store.say("۱۰۰ هزار تومان ناهار خریدم")
            store.say("علی بهم ۵۰۰ هزار تومان داد")
            val expense = store.home().purchases.single()
            val income = store.home().incomes.single()
            fun SavedExpense.field(title: String = this.title, day: String = businessDate, category: String = this.category,
                wallet: String = this.wallet, amount: Long? = amountIrr) = amend(title, day, category, wallet, amount)
            assertNull(expense.field(title = " "))
            assertNull(expense.field(title = "x".repeat(121)))
            assertNull(expense.field(day = "2026-02-30"))
            assertNull(expense.field(day = java.time.LocalDate.parse(paymentDay()).plusDays(1).toString()))
            assertNull(expense.field(category = "income"))
            assertNull(expense.field(wallet = "cash"))
            assertNull(expense.field(amount = null))
            assertNull(income.field(category = "food"))
            // A long title from an old backup may stay, but not be replaced by another long one.
            assertNotNull(expense.copy(title = "x".repeat(300)).field(day = "2026-12-01", title = "x".repeat(300)))
            for (bad in listOf(expense.amendment, expense.amendment.copy(title = " x"), expense.amendment.copy(day = "1405/10/01")))
                assertThrows(IllegalArgumentException::class.java) { runBlocking { store.amend(expense, bad, true) } }
            assertEquals(2, db.guest().entries().size)
        } finally { db.close() }
        Unit
    }

    @Test fun aScheduledPaymentStaysLinkedAfterEveryCorrection() = runBlocking {
        val db = database()
        val target = database()
        try {
            val store = GuestStore(db)
            store.home()
            store.schedule(DuePlan("Rent", DueKind.RENT, 750, "2026-12-01", 2, false))
            val slot = store.home().dues.first()
            val tomorrow = java.time.LocalDate.parse(paymentDay()).plusDays(1).toString()
            assertEquals(Outcome.STALE, store.settle(slot, tomorrow, "bank", 0, true))
            // Recorded today, paid earlier.
            assertEquals(Outcome.SAVED, store.settle(slot, "2026-12-03", "bank", 0, true))
            val paid = store.home().purchases.single()
            assertEquals("2026-12-03", paid.businessDate)
            assertEquals(Outcome.SAVED, store.amend(paid, Amendment("Rent and heating", "2026-12-02", "food", "wallet", 900), true))
            val once = store.home().purchases.single()
            assertEquals(Outcome.SAVED, store.amend(once, once.amendment.copy(category = "other"), true))
            val last = store.home().purchases.single()
            assertTrue(store.settlesDue(last.id))
            assertEquals(paid.id, store.home().dues.single { it.id == slot.id }.paymentId)
            assertEquals(Outcome.STALE, store.settle(slot, "2026-12-03", "bank", 1, true))

            RestorePlan.parse(unseal(seal(db.archive(), secret), secret)).install(target)
            assertEquals(last, GuestStore(target).home().purchases.single())
            assertTrue(GuestStore(target).settlesDue(last.id))
            assertEquals(db.guest().dues(), target.guest().dues())

            // The cloud expects the original amount and record. The person learns that before anything is sent.
            val queue = JSONObject().put("plans", true).put("tasks", false).put("money", true).put("operations", JSONObject())
            val refused = runCatching { db.selection(newId(), newId(), newId(), 0, JSONObject(), queue, true) }.exceptionOrNull()
            assertEquals("guest.plan_local", (refused as CloudError).code)
            store.say("۱۰۰ هزار تومان ناهار خریدم")
            val rest = db.selection(newId(), newId(), newId(), 0, JSONObject(), queue.put("plans", false), true)
            assertEquals(1, rest.excluded)
            assertEquals(1, rest.rows.count { it.type == "RecordExpense" })
        } finally { db.close(); target.close() }
    }

    /** Seals any payload under any header, as a wrong or hostile writer could. */
    private fun sealAs(header: String, payload: JSONObject): ByteArray {
        val prefix = header.encodeToByteArray() + ByteArray(28) { 7 }
        val key = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
            .generateSecret(PBEKeySpec(secret.toCharArray(), prefix.copyOfRange(5, 21), 600_000, 256)).encoded
        return prefix + Cipher.getInstance("AES/GCM/NoPadding").run {
            init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, prefix, 21, 12))
            updateAAD(prefix)
            doFinal(payload.toString().encodeToByteArray())
        }
    }

    @Test fun onlyAFileWithCorrectedFieldsNeedsAVersion7Reader() = runBlocking {
        val db = database()
        val target = database()
        try {
            val store = GuestStore(db)
            store.home()
            fun version(file: ByteArray) = file.copyOfRange(0, 5).decodeToString()
            store.say("۱۰۰ هزار تومان ناهار خریدم")
            val first = store.home().purchases.single()
            store.amend(first, first.amendment.copy(amountIrr = 1200000), true)
            val plain = db.archive()
            assertEquals("HMRB1", version(seal(plain, secret)))
            store.say("علی بهم ۵۰۰ هزار تومان داد")
            assertEquals("HMRB6", version(seal(db.archive(), secret)))
            val second = store.home().purchases.single()
            store.amend(second, second.amendment.copy(day = "2026-12-01"), true)
            val archive = db.archive()
            val file = seal(archive, secret)
            assertEquals("HMRB7", version(file))
            RestorePlan.parse(unseal(file, secret)).also { assertEquals(listOf(1, 1), listOf(it.purchases, it.incomes)) }.install(target)
            assertEquals(store.home().purchases, GuestStore(target).home().purchases)
            assertEquals(db.guest().postings().toSet(), target.guest().postings().toSet())

            assertEquals(archive.toString(), unseal(sealAs("HMRB7", archive), secret).toString())
            for ((header, payload) in listOf("HMRB1" to archive, "HMRB5" to archive, "HMRB6" to archive, "HMRB7" to plain, "HMRB8" to archive))
                assertTrue(header, runCatching { unseal(sealAs(header, payload), secret) }.isFailure)

            val changes = listOf<(JSONObject, JSONObject) -> Unit>(
                { reversal, _ -> reversal.put("title", "x") },
                { reversal, _ -> reversal.put("businessDate", "2026-12-02") },
                { reversal, _ -> reversal.put("wallet", "bank") },
                { reversal, _ -> reversal.put("category", "transport") },
                { _, replacement -> replacement.put("root", newId()) },
                { _, replacement -> replacement.put("income", true).put("category", "other") },
                { _, replacement -> replacement.put("capturedAt", JSONObject.NULL) },
                { _, replacement -> replacement.put("wallet", "purse") },
                { _, replacement -> replacement.put("title", " ") },
            )
            for ((i, change) in changes.withIndex()) {
                val bad = JSONObject(archive.toString())
                val rows = bad.getJSONArray("entries").let { list -> List(list.length()) { list.getJSONObject(it) } }
                fun last(kind: String) = rows.filter { it.getString("kind") == kind }.maxBy { it.getInt("version") }
                change(last("reversal"), last("replacement"))
                assertTrue("change $i", runCatching { RestorePlan.parse(bad) }.isFailure)
            }
        } finally { db.close(); target.close() }
    }

    @Test fun theFormAsksTheSameQuestionAsTheStore() {
        val row = SavedExpense("id", "Lunch", "2026-12-20", "wallet", "food", 500)
        val strict = WalletPolicy("bank", 0, true, Policy.BLOCK, Policy.WARN)
        assertEquals(Check.OK, row.guard(row.amendment.copy(title = "Dinner"), WalletPolicy("wallet", unknown = Policy.BLOCK)))
        assertEquals(Check.UNKNOWN, row.guard(row.amendment.copy(amountIrr = 400), WalletPolicy("wallet")))
        assertEquals(Check.NEGATIVE, row.guard(row.amendment.copy(wallet = "bank"), strict))
        assertEquals("bank", row.payer(row.amendment.copy(wallet = "bank")))
        assertEquals("wallet", row.copy(income = true).payer(row.amendment.copy(wallet = "bank")))
    }

    private suspend fun GuestStore.remove(row: SavedExpense, acknowledged: Boolean = false) = correct(row, null,
        listOf("wallet", "bank").associateWith { home().policy(it).version }, acknowledged)

    @Test fun aDeletedRecordLeavesEveryTotalAndKeepsItsHistory() = runBlocking {
        val db = database()
        try {
            val store = GuestStore(db)
            store.home()
            store.say("۱۰۰ هزار تومان ناهار خریدم")
            store.say("۲۰۰ هزار تومان تاکسی گرفتم")
            // An expense gives money back, so even a strict account never asks.
            store.known("wallet")
            val taxi = store.home().purchases.single { it.amountIrr == 2000000L }
            val lunch = store.home().purchases.single { it.amountIrr == 1000000L }
            val before = db.guest().entries()
            assertEquals(Outcome.STALE, store.correct(taxi, null, mapOf("wallet" to 0L), true))
            assertEquals(Outcome.SAVED, store.remove(taxi))
            assertEquals(listOf(lunch), store.home().purchases)
            assertEquals(-1000000L, net(db, "wallet"))
            assertTrue(db.guest().entries().containsAll(before))
            val reversal = db.guest().entries().single { it.kind == "reversal" }
            assertEquals(before.single { it.id == taxi.id }.copy(id = reversal.id, kind = "reversal", previous = taxi.id,
                createdAt = reversal.createdAt), reversal)
            // The chain has ended.
            assertEquals(Outcome.STALE, store.remove(taxi))
            assertEquals(Outcome.STALE, store.amend(taxi, taxi.amendment.copy(title = "Again"), true))

            // A corrected record goes as a whole, and the first amount does not come back.
            store.configure(store.home().policy("wallet").copy(negative = Policy.ALLOW))
            store.amend(lunch, lunch.amendment.copy(title = "Dinner", amountIrr = 1500000))
            assertEquals(Outcome.SAVED, store.remove(store.home().purchases.single()))
            assertTrue(store.home().purchases.isEmpty())
            assertEquals(0L, net(db, "wallet"))
            assertEquals(6, db.guest().entries().size)
        } finally { db.close() }
        Unit
    }

    @Test fun deletingAnIncomeAsksTheAccountThatLosesTheMoney() = runBlocking {
        val db = database()
        try {
            val store = GuestStore(db)
            store.home()
            store.say("علی بهم ۵۰۰ هزار تومان داد")
            val income = store.home().incomes.single()
            assertEquals(Outcome.WARNING, store.remove(income))
            store.known("wallet")
            store.say("۴۰۰ هزار تومان ناهار خریدم")
            assertEquals(Outcome.BLOCKED, store.remove(income, true))
            store.known("wallet", Policy.WARN)
            assertEquals(Outcome.WARNING, store.remove(income))
            assertEquals(1, store.home().incomes.size)
            assertEquals(Outcome.SAVED, store.remove(income, true))
            assertTrue(store.home().incomes.isEmpty())
            assertEquals(-4000000L, net(db, "wallet"))
        } finally { db.close() }
        Unit
    }

    @Test fun deletingAPaymentOpensOnlyItsOwnDueAgain() = runBlocking {
        val db = database()
        try {
            val store = GuestStore(db)
            store.home()
            store.schedule(DuePlan("Rent", DueKind.RENT, 750, "2026-12-01", 3, false))
            val slots = store.home().dues
            store.settle(slots[0], "2026-12-03", "bank", 0, true)
            store.settle(slots[1], "2026-12-03", "bank", 1, true)
            store.cancelDue(slots[2], true)
            val paid = store.home().dues.first { it.id == slots[0].id }.paymentId
            val row = store.home().purchases.single { it.id == paid }
            assertEquals(Outcome.SAVED, store.amend(row, row.amendment.copy(title = "Heating", amountIrr = 900), true))
            assertEquals(Outcome.SAVED, store.remove(store.home().purchases.single { it.title == "Heating" }))
            val after = db.guest().dues().associateBy { it.id }
            assertEquals(slots[0], after[slots[0].id])
            assertNotNull(after.getValue(slots[1].id).paymentId)
            assertTrue(after.getValue(slots[2].id).cancelled)
            RestorePlan.parse(db.archive())
            val version = store.home().policy("bank").version
            assertEquals(Outcome.SAVED, store.settle(slots[0], "2026-12-04", "bank", version, true))
            val again = store.home().dues.first { it.id == slots[0].id }.paymentId
            assertNotEquals(paid, again)
            assertEquals(1500L, -net(db, "bank"))
            RestorePlan.parse(db.archive())
        } finally { db.close() }
        Unit
    }

    @Test fun aDeletedRecordTravelsOnlyInAVersion7File() = runBlocking {
        val db = database()
        val target = database()
        try {
            val store = GuestStore(db)
            store.home()
            store.say("۱۰۰ هزار تومان ناهار خریدم")
            store.say("۲۰۰ هزار تومان تاکسی گرفتم")
            store.say("علی بهم ۵۰۰ هزار تومان داد")
            val plain = db.archive()
            store.remove(store.home().purchases.single { it.amountIrr == 2000000L })
            val archive = db.archive()
            val file = seal(archive, secret)
            assertEquals("HMRB7", file.copyOfRange(0, 5).decodeToString())
            val plan = RestorePlan.parse(unseal(file, secret))
            assertEquals(listOf(1, 1), listOf(plan.purchases, plan.incomes))
            plan.install(target)
            assertEquals(store.home().purchases, GuestStore(target).home().purchases)
            assertEquals(net(db, "wallet"), net(target, "wallet"))
            for ((header, payload) in listOf("HMRB1" to archive, "HMRB6" to archive, "HMRB7" to plain))
                assertTrue(header, runCatching { unseal(sealAs(header, payload), secret) }.isFailure)

            fun JSONObject.rows() = getJSONArray("entries").let { list -> List(list.length()) { list.getJSONObject(it) } }
            fun row(from: JSONObject, kind: String, previous: JSONObject) = JSONObject(from.toString()).put("id", newId())
                .put("kind", kind).put("previous", previous.getString("id")).put("version", previous.getInt("version") + 1)
            val broken = listOf<(JSONObject) -> Unit>(
                { it.getJSONArray("entries").put(row(it.rows().first { r -> r.getString("kind") == "reversal" }, "reversal",
                    it.rows().single { r -> r.getString("kind") == "purchase" && r.getString("irr") == "2000000" })) },
                { it.rows().single { r -> r.getString("kind") == "reversal" }.put("kind", "replacement") },
                { val end = it.rows().single { r -> r.getString("kind") == "reversal" }
                    it.getJSONArray("entries").put(row(end, "reversal", end)).put(row(end, "replacement", end)) },
                { it.rows().single { r -> r.getString("kind") == "reversal" }.put("irr", "1") },
                { it.rows().single { r -> r.getString("kind") == "reversal" }.put("title", "x") },
            )
            for ((i, change) in broken.withIndex()) {
                val bad = JSONObject(archive.toString()).also(change)
                assertTrue("change $i", runCatching { RestorePlan.parse(bad) }.isFailure)
            }
            // A due cannot stay paid by a record that is gone.
            store.schedule(DuePlan("Rent", DueKind.RENT, 750, "2026-12-01", 1, false))
            store.settle(store.home().dues.single(), "2026-12-03", "bank", 0, true)
            val payment = requireNotNull(store.home().dues.single().paymentId)
            store.remove(store.home().purchases.single { it.id == payment })
            val lost = db.archive()
            lost.getJSONArray("dues").getJSONObject(0).put("state", "paid").put("paymentId", payment)
            assertTrue(runCatching { RestorePlan.parse(lost) }.isFailure)

            // The cloud never hears of it, and it does not count as a record that stayed behind.
            val queue = JSONObject().put("plans", true).put("tasks", false).put("money", true).put("operations", JSONObject())
            val sent = db.selection(newId(), newId(), newId(), 0, JSONObject(), queue, true)
            assertEquals(0, sent.excluded)
            assertEquals(listOf("RecordExpense", "RecordIncome", "ImportDuePlan").sorted(),
                sent.rows.map { it.type }.filter { it != "CreateAccount" }.sorted())
            assertTrue("open" in sent.rows.single { it.type == "ImportDuePlan" }.payload["slots"].toString())
        } finally { db.close(); target.close() }
    }
}
