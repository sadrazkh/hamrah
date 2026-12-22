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
import hamrah.sync.*
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.security.KeyStore
import java.security.cert.CertificateFactory
import java.time.OffsetDateTime
import java.time.ZoneId
import java.util.Base64
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManagerFactory

/** Opt-in test against the .NET loopback fixture. Uses its temporary public certificate only. */
@RunWith(AndroidJUnit4::class)
class LiveConnectionTest {
    @Test fun roundTrip() {
        val path = System.getenv("HAMRAH_FIXTURE")
        assumeTrue(!path.isNullOrBlank())
        val dir = File(requireNotNull(path))
        val data = JSONObject(File(dir, "run.json").readText())
        val origin = data.getString("url")
        require(Regex("https://127[.]0[.]0[.]1:[0-9]+").matches(origin))
        val runId = data.getString("run")
        val username = "android_${runId.take(20)}"
        val password = "Synthetic-$runId"
        val cert = CertificateFactory.getInstance("X.509").generateCertificate(
            Base64.getDecoder().decode(data.getString("certificate")).inputStream())
        val trust = KeyStore.getInstance(KeyStore.getDefaultType()).apply {
            load(null, null)
            setCertificateEntry("loopback", cert)
        }
        val managers = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()).apply { init(trust) }
        val tls = SSLContext.getInstance("TLS").apply { init(null, managers.trustManagers, null) }
        val wire = UrlTransport { url ->
            require(url.toString().startsWith("$origin/"))
            (url.openConnection() as HttpsURLConnection).apply { sslSocketFactory = tls.socketFactory }
        }
        val storage = object : CloudStorage {
            private var saved: String? = null
            override fun read(): String? = saved
            override fun write(data: String) { saved = data }
        }
        var dropped = false
        var attempted = 0
        var pushes = 0
        var routineCommands = false
        val transport = CloudTransport { url, endpoint, body, bearer ->
            if (endpoint == "/v1/guest/chunks") attempted++
            val response = wire.request(url, endpoint, body, bearer)
            if (endpoint == "/v1/sync/push" && System.getenv("HAMRAH_VERIFY_WEB") != "1" && !routineCommands) {
                pushes++
                throw CloudError("network")
            }
            if (endpoint == "/v1/guest/chunks" && response.optString("state") == "completed" && !dropped) {
                dropped = true
                throw CloudError("network")
            }
            response
        }
        val db = Room.inMemoryDatabaseBuilder(ApplicationProvider.getApplicationContext<Context>(), GuestDb::class.java).build()
        try {
            runBlocking {
                val client = CloudClient(db, storage, transport)
                if (System.getenv("HAMRAH_VERIFY_WEB") == "1") {
                    val shared = client.login(origin, username, password)
                    if (System.getenv("HAMRAH_WRITING")=="1") {
                        val current = client.privateAction(shared,PrivateAction.Read)
                        val pending = JSONObject(File(dir,"synthetic-draft.json").readText())
                        val localEdit = client.privateAction(current,PrivateAction.Save(pending))
                        val joined = client.privateAction(localEdit,PrivateAction.Send(pending.getString("operationId")))
                        val row = requireNotNull(joined.writing).records.single()
                        val versions = row.getJSONArray("heads").objects().map { it.getString("body") }
                        assertEquals(setOf("Browser offline","Android offline"),versions.toSet())
                        val stale = writingDraft(row,0,"Old review")
                        val reviewed = writingDraft(row,1,"Both retained in review")
                        client.privateAction(joined,PrivateAction.Save(stale))
                        client.privateAction(joined,PrivateAction.Save(reviewed))
                        val done = client.privateAction(joined,PrivateAction.Send(reviewed.getString("operationId")))
                        assertEquals(1,requireNotNull(done.writing).records.single().getJSONArray("heads").length())
                        try {
                            client.privateAction(done,PrivateAction.Send(stale.getString("operationId")))
                            fail("A stale merge must be rejected")
                        } catch (_: CloudError) {
                            assertEquals(1,requireNotNull(client.restore().writing).pending.size)
                        }
                    }
                    val habit = shared.habits.single { it.title == "Read together" }
                    assertEquals(1, habit.days.size)
                    assertEquals("stopped", shared.focus?.state)
                    assertEquals(2, shared.tasks.size)
                    assertTrue("The browser reopened the completed occurrence", shared.tasks.none { it.done })
                    assertEquals(2, shared.expenses.size)
                    assertTrue(shared.expenses.all { it.amountIrr == 2500000L })
                    val slot = shared.tasks.first()
                    val moved = client.moveOccurrence(slot, "2031-02-20", "12:45")
                    val shifted = moved.tasks.single { it.id == slot.id }
                    assertEquals("12:45", shifted.time)
                    assertEquals("2031-02-20", shifted.date)
                    val deleted = client.trashTask(shifted)
                    assertEquals(1, deleted.tasks.size)
                    val trashed = requireNotNull(client.trash().trash).single()
                    val restored = client.restoreTask(trashed)
                    assertEquals(2, restored.tasks.size)
                    assertEquals(2, restored.expenses.size)
                    val cash = financeCommand("CreateAccount", JSONObject().put("name", "Pocket")
                        .put("kind", "cash").put("openingAmount", "2000000"))
                    val funded = client.postFinance(restored, cash, "Pocket")
                    val wallet = funded.finance.accounts.single { it.name == "Pocket" }
                    assertTrue(wallet.known)
                    assertEquals("2000000", wallet.net.toString())
                    val category = funded.finance.categories.first { it.kind == "expense" }
                    val expense = financeCommand("RecordExpense", JSONObject().put("amount", "25000")
                        .put("accountId", wallet.id).put("categoryId", category.id).put("description", "Bus"))
                    val paid = client.postFinance(funded, expense, "Bus")
                    assertEquals("1975000", paid.finance.accounts.single { it.id == wallet.id }.net.toString())
                    assertEquals(3, paid.expenses.size)
                    val latest = paid.finance.entries.single { it.title == "Bus" }
                    val corrected = client.postFinance(paid, financeCommand("CorrectEntry", JSONObject()
                        .put("effectiveEntryId", latest.id).put("amount", "35000"), latest), "Correct")
                    assertEquals("1965000", corrected.finance.accounts.single { it.id == wallet.id }.net.toString())
                    val active = corrected.finance.entries.single { it.title == "Bus" }
                    val cancelled = client.postFinance(corrected, financeCommand("CancelEntry", JSONObject()
                        .put("effectiveEntryId", active.id), active), "Cancel")
                    assertEquals("2000000", cancelled.finance.accounts.single { it.id == wallet.id }.net.toString())
                    assertEquals(2, cancelled.expenses.size)
                    val policy = requireNotNull(cancelled.finance.accounts.single { it.id == wallet.id }.policy)
                    val updated = client.postFinance(cancelled, policy.command("warn", "block"), "Policy")
                    assertEquals("block", updated.finance.accounts.single { it.id == wallet.id }.policy?.negative)
                    val target = updated.tasks.first()
                    val queued = client.setTaskDone(target, true, defer = true)
                    assertEquals(1, queued.edits.size)
                    assertFalse(queued.tasks.single { it.id == target.id }.done)
                    val worker = CloudClient(db, storage, transport)
                    val delivered = worker.background(worker.restore())
                    assertTrue(delivered.edits.isEmpty())
                    assertTrue(delivered.tasks.single { it.id == target.id }.done)
                    val series = worker.createPlan(delivered, PlanInput("Weekly call", "2031-02-20", "12:45",
                        frequency = "weekly", endsOn = "2031-02-27"))
                    val slots = series.tasks.filter { it.title == "Weekly call" }
                    assertEquals(2, slots.size)
                    assertTrue(slots.all { it.reminderMinutes == 10 })
                    val changedReminder = worker.setReminder(slots.first(), 0)
                    assertEquals(0, changedReminder.tasks.single { it.id == slots.first().id }.reminderMinutes)
                    assertEquals(10, changedReminder.tasks.single { it.id == slots.last().id }.reminderMinutes)
                    val extended = worker.extendSeries(changedReminder.tasks.single { it.id == slots.first().id }, "2031-03-06")
                    val longer = extended.tasks.filter { it.title == "Weekly call" }
                    assertEquals(3, longer.size)
                    assertEquals(0, longer.single { it.id == slots.first().id }.reminderMinutes)
                    assertTrue(longer.any { it.date == "2031-03-06" && it.reminderMinutes == 10 })
                    val captured = worker.captureText(extended, "Spent 250 on coffee. Call Sara tomorrow at 9 am.", false)
                    val call = captured.drafts.single { it.intent == "CreateTask" }
                    val confirmed = worker.confirmDraft(captured, call)
                    assertEquals(extended.tasks.size + 1, confirmed.tasks.size)
                    assertEquals(changedReminder.expenses.size, confirmed.expenses.size)
                    assertTrue(confirmed.drafts.any { it.intent == "RecordExpense" })
                    assertNull(client.logout().ownerId)
                    return@runBlocking
                }
                val local = GuestStore(db)
                local.home()
                if (System.getenv("HAMRAH_PLAN_IMPORT") == "1") {
                    local.schedule(hamrah.storage.DuePlan("House", hamrah.storage.DueKind.RENT, 123000,
                        "2024-01-31", 3, false))
                    val slots = db.guest().dues().sortedBy { it.number }
                    assertEquals(Outcome.SAVED, local.settle(slots.first(), hamrah.storage.paymentDay(), "wallet", 0, true))
                    assertEquals(Outcome.SAVED, local.cancelDue(slots.last()))
                    val source = db.guest().dues()
                    val account = client.login(origin, "rent_" + runId.take(16), password, create = true)
                    assertFalse(account.hasQueue)
                    assertEquals(0, attempted)
                    val review = client.preview(includePlans = true)
                    assertEquals(4, review.review.size)
                    val waiting = client.approve(review.review.associate { it.id to "create" }, "transfer")
                    assertEquals("balance.unknown", waiting.warning?.code)
                    try {
                        client.confirmWarning()
                        fail("Expected dropped reply")
                    } catch (e: CloudError) { assertEquals("network", e.code) }
                    assertTrue(dropped)
                    val reopened = CloudClient(db, storage, transport)
                    assertTrue(reopened.restore().pending)
                    val result = reopened.resume()
                    assertTrue(result.completed)
                    assertEquals(slots[1].id, result.finance.dues.single().id)
                    assertEquals(123000L, result.expenses.single().amountIrr)
                    assertEquals(source, db.guest().dues())
                    assertEquals(2, attempted)
                    return@runBlocking
                }
                val now = OffsetDateTime.parse("2026-12-17T14:10:00+03:30").atZoneSameInstant(ZoneId.of("Asia/Tehran"))
                val capture = suggest("Spent 250 on coffee. Call Sara tomorrow at 9 am.", now)
                val draft = Review(local.open(capture), 1, capture.copy(amount = 2500000))
                assertEquals(Outcome.SAVED, local.confirm(draft, Choice.BOTH, true))
                val login = client.login(origin, username, password, create = true)
                assertFalse(login.hasQueue)
                assertEquals(0, login.revision)
                assertEquals(0, attempted)
                assertTrue(client.preview().hasQueue)
                assertFalse(client.cancel().hasQueue)
                val review = client.preview()
                assertEquals(4, review.review.size)
                val warning = client.approve(review.review.associate { it.id to "create" }, "transfer")
                assertEquals("balance.unknown", warning.warning?.code)
                assertTrue(warning.expenses.isEmpty())
                try {
                    client.confirmWarning()
                    fail("Fixture must drop the committed reply")
                } catch (e: CloudError) { assertEquals("network", e.code) }
                assertTrue(dropped)
                val reopened = CloudClient(db, storage, transport)
                assertTrue(reopened.restore().pending)
                val recovered = reopened.resume()
                assertTrue(recovered.completed)
                assertEquals(2500000L, recovered.expenses.single().amountIrr)
                assertEquals(1, recovered.tasks.size)
                assertEquals(2, attempted)
                val open = recovered.tasks.single()
                assertFalse(open.done)
                try {
                    reopened.setTaskDone(open, true)
                    fail("Fixture must drop the state-change reply")
                } catch (e: CloudError) { assertEquals("task.pending", e.code) }
                val reconciled = CloudClient(db, storage, transport)
                assertTrue(reconciled.restore().taskPending)
                val changed = reconciled.refresh()
                assertFalse(changed.taskPending)
                assertEquals(1, pushes)
                assertTrue(changed.tasks.single().done)
                assertTrue(changed.revision > recovered.revision)
                assertEquals(1, changed.expenses.size)
                routineCommands = true
                val seeded = reconciled.createHabit(changed, "Read together")
                val checked = reconciled.checkInHabit(seeded, seeded.habits.single { it.title == "Read together" })
                assertEquals(1, checked.habits.single().days.size)
                val running = reconciled.focusAction(checked, "start")
                assertEquals("running", running.focus?.state)
                val paused = reconciled.focusAction(running, "pause")
                assertEquals("paused", paused.focus?.state)
                if (System.getenv("HAMRAH_WRITING")=="1") {
                    val entry = hamrah.storage.PrivateWriting(java.util.UUID.randomUUID().toString(),
                        "Shared journal","Original","2026-03-16",hidden=true)
                    db.guest().upsertWriting(entry.row())
                    val empty = reconciled.privateAction(paused,PrivateAction.Read)
                    assertTrue(requireNotNull(empty.writing).records.isEmpty())
                    val preview = reconciled.privateAction(empty,PrivateAction.Copy(entry.id,false))
                    val copied = reconciled.privateAction(preview,PrivateAction.Copy(entry.id,true))
                    val row = requireNotNull(copied.writing).records.single()
                    val offline = CloudClient(db,storage,CloudTransport { _,_,_,_ -> error("Offline") })
                    val saved = offline.privateAction(copied,PrivateAction.Save(writingDraft(row,0,"Android offline")))
                    File(dir,"synthetic-draft.json").writeText(requireNotNull(saved.writing).pending.single().toString())
                    assertEquals(1,db.guest().writings().size)
                    assertFalse(storage.read()!!.let { JSONObject(it).getJSONObject("replica").toString() }.contains("Shared journal"))
                }
                assertNull(reconciled.logout().ownerId)
                assertNull(reconciled.restore().writing)
                assertEquals(1, local.home().purchases.size)
                assertEquals(1, local.home().tasks.size)
            }
        } finally { db.close() }
    }
}
