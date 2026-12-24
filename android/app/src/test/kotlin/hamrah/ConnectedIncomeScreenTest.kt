package hamrah

import android.os.Bundle
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.AnnotatedString
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import hamrah.composition.AccountModel
import hamrah.planning.showDay
import hamrah.storage.GuestDb
import hamrah.storage.Home
import hamrah.sync.CloudClient
import hamrah.sync.CloudError
import hamrah.sync.CloudStorage
import hamrah.sync.CloudTransport
import hamrah.ui.account.CloudScreen
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog

/** One synthetic account with a ledger that starts empty. It accepts income, new accounts and one kind of draft. */
private class IncomeServer : CloudTransport, CloudStorage {
    private fun id() = UUID.randomUUID().toString()
    private val owner = id()
    private val space = id()
    private val epoch = id()
    private val device = id()
    private val batches = mutableListOf<JSONObject>()
    private val receipts = mutableMapOf<String, JSONObject>()
    val pushes = mutableListOf<JSONObject>()
    var offline = false
    /** The write arrives, then the connection breaks. */
    var lose = false
    private var saved: String? = null
    override fun read() = saved
    override fun write(data: String) { saved = data }

    fun types() = pushes.map { it.getString("type") }
    private fun row(kind: String, id: String, value: JSONObject) = JSONObject().put("kind", kind).put("id", id)
        .put("version", "1").put("action", "upsert").put("value", value)

    private fun apply(command: JSONObject): JSONObject {
        val entity = command.getString("entityId")
        val data = command.getJSONObject("payload")
        val reply = JSONObject().put("operationId", command.getString("operationId")).put("entityId", entity)
        val changes = JSONArray()
        when (command.getString("type")) {
            "RecordIncome" -> {
                changes.put(row("entry", entity, JSONObject().put("kind", "income").put("description", data.getString("description"))
                    .put("businessDate", Instant.parse(data.getString("occurredAt")).atZone(ZoneId.of("Asia/Tehran")).toLocalDate().toString())))
                for ((line, side) in listOf(1 to "debit", 2 to "credit")) changes.put(row("posting", id(), JSONObject().put("entryId", entity)
                    .put("lineNo", line).put("side", side).put("amount", data.getString("amount")).put("accountId", data.getString("accountId"))))
            }
            "CreateAccount" -> {
                val kind = data.getString("kind")
                val category = kind == "income"
                changes.put(row("ledger_account", entity, JSONObject().put("name", data.getString("name"))
                    .put("kind", if (category) "category" else kind).put("accountClass", if (category) "income" else "asset")))
                if (category) changes.put(row("category", id(), JSONObject().put("title", data.getString("name")).put("accountId", entity)))
            }
            else -> {
                if ("ورزش" !in data.getString("text")) return reply.put("status", "rejected").put("code", "draft.rephrase")
                changes.put(row("capture", entity, JSONObject())).put(row("draft_item", id(), JSONObject().put("captureId", entity).put("position", 1).put("intent", "CreateTask")
                    .put("state", "ready").put("missing", JSONArray()).put("payload", JSONObject().put("title", "ورزش صبح"))))
            }
        }
        batches += JSONObject().put("revision", "${batches.size + 1}").put("changes", changes)
        return reply.put("status", "accepted").put("epoch", epoch).put("entityVersion", "1").put("revision", "${batches.size}")
    }

    override fun request(origin: String, path: String, body: JSONObject?, bearer: String?): JSONObject {
        if (offline) throw CloudError("network")
        fun page() = JSONObject().put("workspaceId", space).put("epoch", epoch).put("schemaVersion", 1)
        return when (val route = path.removePrefix("/v1/").substringBefore('?')) {
            "auth/login" -> JSONObject().put("userId", owner).put("channel", "android").put("sessionId", id()).put("deviceId", device)
                .put("workspaceIds", JSONArray().put(space)).put("expiresAt", Instant.now().plusSeconds(86_400).toString())
                .put("accessExpiresAt", Instant.now().plusSeconds(86_000).toString()).put("accessToken", id()).put("refreshToken", id())
            "auth/recovery-code" -> JSONObject().put("supported", false).put("createdAt", JSONObject.NULL)
            "capabilities" -> JSONObject().put("liveEnabled", false).put("supportedSchemas", JSONArray().put(1)).put("supportedCommands",
                JSONArray(listOf("CaptureText", "RecordIncome", "CreateAccount")))
            "sync/snapshot" -> page().put("asOfRevision", "0").put("finalCursor", "0").put("records", JSONArray())
            "sync/changes" -> {
                val seen = path.substringAfter("cursor=").substringBefore('&').toInt()
                page().put("batches", JSONArray(batches.drop(seen).map { JSONObject(it.toString()) })).put("hasMore", false)
                    .put("nextCursor", "${batches.size}")
            }
            "sync/ack" -> JSONObject()
            "sync/push" -> {
                val command = body!!.getJSONArray("commands").getJSONObject(0)
                pushes += JSONObject(command.toString())
                val receipt = apply(command)
                receipts[command.getString("operationId")] = receipt
                if (lose) throw CloudError("network")
                JSONObject().put("results", JSONArray().put(receipt))
            }
            else -> if (route.startsWith("sync/receipts/")) receipts[route.substringAfterLast('/')] ?: throw CloudError("receipt.missing")
                else throw CloudError("unsupported")
        }
    }
}

/** Writes incomes in the connected assistant, the way a signed-in person does. */
@RunWith(RobolectricTestRunner::class)
// Compose keeps one frame clock per class loader, so this otherwise empty package name gives the class its own.
@Config(sdk = [35], qualifiers = "fa-w411dp-h9000dp", instrumentedPackages = ["hamrah.incomescreen"])
class ConnectedIncomeScreenTest {
    class Screen : ComponentActivity() {
        override fun onCreate(savedInstanceState: Bundle?) {
            super.onCreate(savedInstanceState)
            setContent { MaterialTheme { Column { CloudScreen(model, Home(emptyList(), emptyList(), emptyList(), emptyList()), true) } } }
        }
    }
    companion object { private lateinit var model: AccountModel }

    private val db = Room.inMemoryDatabaseBuilder(ApplicationProvider.getApplicationContext(), GuestDb::class.java).build()
    private val server = IncomeServer()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val controller by lazy { Robolectric.buildActivity(Screen::class.java) }
    private val today = LocalDate.now(ZoneId.of("Asia/Tehran"))
    private val message = "کار، هزینه یا درآمد"
    private val send = "ارسال برای پیش‌نمایش"
    private val form = "درآمد از پیام تو"
    private val clear = "علی ۵۰۰ هزار تومن بهم داد"

    @After fun close() {
        controller.close()
        scope.cancel()
        db.close()
    }

    private fun compose(view: View): List<ViewRootForTest> = when (view) {
        is ViewRootForTest -> listOf(view)
        is ViewGroup -> (0 until view.childCount).flatMap { compose(view.getChildAt(it)) }
        else -> emptyList()
    }
    private fun nodes(node: SemanticsNode): List<SemanticsNode> = listOf(node) + node.children.flatMap(::nodes)
    /** The top dialog. A new account opens above the income form, which comes back when it closes. */
    private fun dialog() = ShadowDialog.getShownDialogs().lastOrNull { it.isShowing }
    /** An open dialog covers the screen, so only its nodes count. */
    private fun visible() = compose((dialog()?.window ?: controller.get().window).decorView).flatMap {
        // Robolectric does not draw, and a lazy list adds its new rows only while it is measured.
        it.measureAndLayoutForTest()
        nodes(it.semanticsOwner.rootSemanticsNode)
    }
    private fun SemanticsNode.label() = config.getOrNull(SemanticsProperties.ContentDescription)?.joinToString(" ")
        ?: config.getOrNull(SemanticsProperties.Text)?.joinToString(" ") { it.text }.orEmpty()
    private val SemanticsNode.enabled get() = SemanticsProperties.Disabled !in config

    private fun until(what: String, ready: () -> Boolean) {
        repeat(200) {
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(32))
            if (ready()) return
            Thread.sleep(25)
        }
        throw AssertionError("Missing $what in ${visible().map { it.label() }.filter(String::isNotBlank)}")
    }
    private fun see(text: String) = until("\"$text\"") { visible().any { text in it.label() } }
    private fun gone(text: String) = until("no \"$text\"") { visible().none { text in it.label() } }
    private fun button(text: String) = visible().lastOrNull { it.label() == text && SemanticsActions.OnClick in it.config }
    private fun press(text: String) {
        until("enabled \"$text\"") { button(text)?.enabled == true }
        button(text)!!.config[SemanticsActions.OnClick].action!!.invoke()
    }
    private fun field(label: String) = visible().firstOrNull { node ->
        SemanticsActions.SetText in node.config && nodes(node).any { it.label().startsWith(label) }
    }
    private fun content(label: String): String {
        until("field \"$label\"") { field(label) != null }
        return field(label)!!.config[SemanticsProperties.EditableText].text
    }
    private fun type(label: String, text: String) {
        until("enabled field \"$label\"") { field(label)?.enabled == true }
        field(label)!!.config[SemanticsActions.SetText].action!!.invoke(AnnotatedString(text))
    }
    private fun idle() = until("a finished request") { !model.busy }
    private fun closed() = until("a closed dialog") { dialog() == null && !model.busy }
    private fun say(text: String) {
        type(message, text)
        press(send)
    }
    private fun box(text: String) = until("\"$text\" in the box") { content(message) == text }
    private fun save() {
        press("بررسی")
        press("تأیید و ثبت")
        closed()
    }
    private fun incomes() = server.pushes.filter { it.getString("type") == "RecordIncome" }.map { it.getJSONObject("payload") }

    // Keep one activity for the whole walk. Compose holds its frame clock for the lifetime of the process.
    @Test fun incomeFromTheConnectedAssistant() {
        model = AccountModel(ApplicationProvider.getApplicationContext(), db, scope, CloudClient(db, server, server))
        controller.setup()
        until("sign in") { model.state != null && !model.busy }
        model.signIn("https://example.invalid", "test_user", "synthetic password", false)
        until("account") { model.state?.ownerId != null && !model.busy }
        online()
        press("دستیار متنی ابری")
        aMissingAccountAndCategoryAreCreatedFirst()
        anUnclearAmountIsAsked()
        theOtherPartsStayInTheBox()
        itIsNotIncome()
        aLostAnswerIsNotRecordedTwice()
        offlineItWaitsInTheQueue()
    }
    private fun online() {
        server.offline = false
        model.refreshCloud()
        until("connection") { !model.busy && !model.deferWrites }
    }

    private fun aMissingAccountAndCategoryAreCreatedFirst() {
        say("دیروز $clear")
        see(form)
        see("هنوز دستهٔ درآمد نداری.")
        assertFalse(button("بررسی")!!.enabled)
        press("ساخت حساب")
        type("نام", "کیف پول")
        save(nested = true)
        gone("هنوز حساب نقدی یا بانکی نداری.")
        press("ساخت دستهٔ درآمد")
        type("نام", "هدیه")
        save(nested = true)
        gone("هنوز دستهٔ درآمد نداری.")
        // Nothing was lost underneath, and the only account and category are suggested.
        assertEquals("500000", content("مبلغ"))
        assertEquals(showDay(today.minusDays(1), true), content("روز دریافت"))
        press("بررسی")
        see("کیف پول")
        assertEquals(listOf("CreateAccount", "CreateAccount"), server.types())
        press("تأیید و ثبت")
        closed()
        box("")
        see("درآمد ثبت شد")
        val saved = incomes().single()
        assertEquals("5000000", saved.getString("amount"))
        assertEquals(today.minusDays(1).atTime(12, 0).atZone(ZoneId.of("Asia/Tehran")).toInstant().toString(), saved.getString("occurredAt"))
        assertFalse("دیروز" in saved.getString("description"))
    }
    private fun save(nested: Boolean) {
        press("بررسی")
        press("تأیید و ثبت")
        until("the income form") { nested && !model.busy && visible().any { it.label() == form } }
    }

    private fun anUnclearAmountIsAsked() {
        say("۸۰ تومن از علی گرفتم")
        see("منظورت کدام مبلغ بود؟")
        assertFalse(button("بررسی")!!.enabled)
        // A name for every control and room for a finger.
        for (node in visible().filter { SemanticsActions.OnClick in it.config }) {
            assertTrue("a control without a name at ${node.boundsInRoot}", node.label().isNotBlank() || SemanticsActions.SetText in node.config)
            assertTrue("${node.label()} is ${node.touchBoundsInRoot}", node.touchBoundsInRoot.height >= 48 && node.touchBoundsInRoot.width >= 48)
        }
        until("both amounts") { button("۸۰٬۰۰۰ تومان") != null && button("۸۰ تومان") != null }
        press("۸۰٬۰۰۰ تومان")
        until("the chosen amount") { content("مبلغ") == "80000" }
        type("روز دریافت", showDay(today.plusDays(1), true))
        until("a refused day") { button("بررسی")?.enabled == false }
        type("روز دریافت", showDay(today, true))
        save()
        box("")
        assertEquals("800000", incomes().last().getString("amount"))
    }

    private fun theOtherPartsStayInTheBox() {
        val rest = "فردا ساعت ۹ ورزش یادآوری کن"
        say("$clear، $rest")
        see("در کادر دستیار می‌ماند: $rest")
        save()
        box(rest)
        see("بقیهٔ پیام هنوز در کادر است.")
        press(send)
        see("ورزش صبح")
        idle()
        assertEquals(rest, server.pushes.last().getJSONObject("payload").getString("text"))
        box("")
    }

    private fun itIsNotIncome() {
        val before = incomes().size
        say(clear)
        press("درآمد نیست، پیشنهاد کار یا هزینه بگیر")
        until("a normal request") { !model.busy && server.types().last() == "CaptureText" }
        // The server could not read it either. The text stays, and the same answer is not asked for again.
        box(clear)
        val sent = server.pushes.size
        press(send)
        until("a second request") { !model.busy && server.pushes.size == sent + 1 }
        assertNull(dialog())
        assertEquals(before, incomes().size)
        type(message, "")
    }

    private fun aLostAnswerIsNotRecordedTwice() {
        val before = incomes().size
        say("مامان یک میلیون تومن برام ریخت")
        server.lose = true
        press("بررسی")
        press("تأیید و ثبت")
        until("an uncertain result") { !model.busy && model.state?.finance?.pending == true }
        // Nothing can be entered until the receipt is checked.
        gone(message)
        server.lose = false
        press("بررسی رسید")
        until("a checked receipt") { !model.busy && model.state?.finance?.pending == false }
        box("")
        assertEquals(before + 1, incomes().size)
        assertEquals(before + 1, model.state!!.finance.entries.size)
    }

    private fun offlineItWaitsInTheQueue() {
        val before = server.pushes.size
        server.offline = true
        model.disconnected()
        until("offline") { model.deferWrites }
        say("فردا ساعت ۹ ورزش یادآوری کن")
        see("متن همین‌جا مانده است.")
        box("فردا ساعت ۹ ورزش یادآوری کن")
        say(clear)
        save()
        until("the queue") { model.state?.edits?.size == 1 }
        box("")
        assertEquals(before, server.pushes.size)
        online()
        until("the sent income") { !model.busy && model.state?.edits?.isEmpty() == true }
        assertEquals(before + 1, server.pushes.size)
        assertEquals("RecordIncome", server.types().last())
    }
}
