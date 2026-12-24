package hamrah

import android.os.Looper
import android.view.View
import android.view.ViewGroup
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.AnnotatedString
import androidx.lifecycle.ViewModelProvider
import hamrah.composition.GuestModel
import hamrah.storage.*
import java.io.File
import java.time.Duration
import java.time.LocalDate
import java.time.ZoneId
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog

/**
 * Edits saved records through the real activity, the way a guest without a network does. The extra package name gives
 * this class its own Robolectric sandbox, because Compose keeps one frame clock per class loader.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "fa-w411dp-h6000dp", instrumentedPackages = ["hamrah.editingscreen"])
class EditingScreenTest {
    private val controller = Robolectric.buildActivity(MainActivity::class.java)
    private val model get() = ViewModelProvider(controller.get())[GuestModel::class.java]

    @After fun close() { controller.close() }

    private fun compose(view: View): List<ViewRootForTest> = when (view) {
        is ViewRootForTest -> listOf(view)
        is ViewGroup -> (0 until view.childCount).flatMap { compose(view.getChildAt(it)) }
        else -> emptyList()
    }
    private fun nodes(node: SemanticsNode): List<SemanticsNode> = listOf(node) + node.children.flatMap(::nodes)
    private fun dialog() = ShadowDialog.getLatestDialog()?.takeIf { it.isShowing }
    private fun visible() = listOfNotNull(dialog()?.window?.decorView, controller.get().window.decorView)
        .flatMap(::compose).flatMap {
            // Robolectric does not draw, and a lazy list adds its new rows only while it is measured.
            it.measureAndLayoutForTest()
            nodes(it.semanticsOwner.rootSemanticsNode)
        }
    private fun SemanticsNode.label() = config.getOrNull(SemanticsProperties.ContentDescription)?.joinToString(" ")
        ?: config.getOrNull(SemanticsProperties.Text)?.joinToString(" ") { it.text }.orEmpty()

    /** Room answers from another thread, so advance frames until the expected state is on the screen. */
    private fun until(what: String, ready: () -> Boolean) {
        repeat(200) {
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(32))
            if (ready()) return
            Thread.sleep(25)
        }
        throw AssertionError("Missing $what in ${visible().map { it.label() }.filter(String::isNotBlank)}")
    }
    private fun find(text: String): SemanticsNode {
        until("\"$text\"") { visible().any { it.label() == text } }
        return visible().first { it.label() == text }
    }
    private fun press(text: String) {
        val node = find(text)
        assertFalse("\"$text\" is disabled", SemanticsProperties.Disabled in node.config)
        requireNotNull(node.config.getOrNull(SemanticsActions.OnClick)?.action) { "\"$text\" is not a button" }.invoke()
    }
    private fun field(label: String): SemanticsNode {
        fun match() = visible().firstOrNull { node ->
            SemanticsActions.SetText in node.config && nodes(node).any { it.label().startsWith(label) }
        }
        until("field \"$label\"") { match() != null }
        return requireNotNull(match())
    }
    private fun content(label: String) = field(label).config.getOrNull(SemanticsProperties.EditableText)?.text
    private fun type(label: String, text: String) {
        field(label).config[SemanticsActions.SetText].action!!.invoke(AnnotatedString(text))
    }
    private fun closed() = until("a closed form") { dialog() == null && !model.busy }

    @Test fun aGuestRepairsSavedRecords() {
        controller.setup()
        until("guest space") { model.home != null && !model.busy }
        runBlocking {
            val dao = model.backupDb.guest()
            dao.addTask(Task("0198a000-0000-7000-8000-000000000001", "تماس با سرا", "Asia/Tehran"))
            dao.addOccurrence(Occurrence("0198a000-0000-7000-8000-000000000002", "0198a000-0000-7000-8000-000000000001",
                "once", "2026-12-26", "09:00", false))
        }
        runBlocking {
            val dao = model.backupDb.guest()
            val id = "0198a000-0000-7000-8000-000000000003"
            dao.addEntry(Entry(id, "قهوه", "2026-12-01", "2026-12-01T09:00:00Z", "Asia/Tehran", "food", "wallet",
                createdAt = "2026-12-01T09:00:00Z"))
            dao.addPosting(Posting(id, "DEBIT", "expense/food", 700000))
            dao.addPosting(Posting(id, "CREDIT", "asset/wallet", 700000))
        }
        model.load()
        press("کارها")
        editTask()
        deleteTask()
        correctMoney()
        everyRowIsReadable()
        deleteMoney()
        eraseEverything()
    }

    private fun editTask() {
        press("ویرایش کار · تماس با سرا")
        assertEquals("۱۴۰۵/۱۰/۰۵", content("تاریخ"))
        type("عنوان کار", "تماس با سارا")
        type("تاریخ", "1405/10/0")
        // Unfinished text stays, cannot be saved, and Back only asks before dropping it.
        assertEquals("1405/10/0", content("تاریخ"))
        find("عنوان، تاریخ و زمان را بررسی کن.")
        requireNotNull(dialog()).onBackPressed()
        press("دور ریختن تغییرها")
        closed()
        assertEquals("تماس با سرا", model.home!!.tasks.single().title)

        press("ویرایش کار · تماس با سرا")
        type("عنوان کار", "تماس با سارا")
        type("تاریخ", "1405/10/06")
        assertEquals("1405/10/06", content("تاریخ"))
        type("ساعت تهران", "۱۰:۱۵")
        press("ذخیرهٔ تغییر")
        closed()
        val task = model.home!!.tasks.single()
        assertEquals(listOf("تماس با سارا", "2026-12-27", "10:15"), listOf(task.title, task.day, task.time))
        find("کار به‌روز شد")
    }

    private fun deleteTask() {
        press("حذف کار · تماس با سارا")
        press("انصراف")
        closed()
        assertEquals(1, model.home!!.tasks.size)
        press("حذف کار · تماس با سارا")
        press("حذف کار")
        closed()
        assertTrue(model.home!!.tasks.isEmpty())
        find("کار حذف شد")
    }

    private fun correctMoney() {
        press("خریدها")
        press("اصلاح خرید · قهوه")
        assertEquals("۱۴۰۵/۰۹/۱۰", content("تاریخ"))
        assertEquals("70000", content("مبلغ"))
        type("تاریخ", "1405/09/09")
        type("مبلغ", "۸۰۰۰۰")
        press("کارت بانکی")
        press("رفت‌وآمد")
        // The balance of the other account is unknown, so saving needs a second look at the final values.
        press("ثبت اصلاح")
        find("با این وضعیت ثبت کن")
        requireNotNull(dialog()).onBackPressed()
        assertEquals("۱۴۰۵/۰۹/۰۹", content("تاریخ"))
        press("ثبت اصلاح")
        press("با این وضعیت ثبت کن")
        closed()
        assertEquals(Amendment("قهوه", "2026-11-30", "transport", "bank", 800000), model.home!!.purchases.single().amendment)
        assertEquals(3, runBlocking { model.backupDb.guest().entries().size })
        find("اصلاح ثبت شد")
    }

    /** What TalkBack needs: a name for every control, no two controls with one name, and room for a finger. */
    private fun checkControls(where: String) {
        val controls = visible().filter { SemanticsActions.OnClick in it.config }
        assertTrue(where, controls.size > 4)
        for (node in controls) {
            assertTrue("$where: a control without a name at ${node.boundsInRoot}", node.label().isNotBlank())
            val size = node.touchBoundsInRoot
            assertTrue("$where: ${node.label()} is ${size.width} x ${size.height}", size.width >= 48 && size.height >= 48)
        }
        val buttons = controls.filter { SemanticsProperties.Selected !in it.config || it.config.getOrNull(SemanticsProperties.Role) == Role.Tab }
        assertEquals(where, emptyMap<String, Int>(), buttons.groupingBy { it.label() }.eachCount().filterValues { it > 1 })
    }

    private fun everyRowIsReadable() {
        val today = LocalDate.now(ZoneId.of("Asia/Tehran"))
        runBlocking {
            val dao = model.backupDb.guest()
            for ((i, title) in listOf("نان", "شیر").withIndex()) {
                dao.addTask(Task("0198a000-0000-7000-8000-00000000001$i", title, "Asia/Tehran"))
                dao.addOccurrence(Occurrence("0198a000-0000-7000-8000-00000000002$i", "0198a000-0000-7000-8000-00000000001$i",
                    "once", today.minusDays(1).toString(), null, i == 1))
            }
            val id = "0198a000-0000-7000-8000-000000000030"
            dao.addEntry(Entry(id, "حقوق", today.toString(), "2026-12-01T09:00:00Z", "Asia/Tehran", "other", "wallet",
                createdAt = "2026-12-01T09:00:00Z", income = true))
            dao.addPosting(Posting(id, "DEBIT", "asset/wallet", 700000))
            dao.addPosting(Posting(id, "CREDIT", "income/other", 700000))
            val lunch = "0198a000-0000-7000-8000-000000000031"
            dao.addEntry(Entry(lunch, "ناهار", today.toString(), "2026-12-01T09:00:00Z", "Asia/Tehran", "food", "wallet",
                createdAt = "2026-12-01T09:00:00Z"))
            dao.addPosting(Posting(lunch, "DEBIT", "expense/food", 700000))
            dao.addPosting(Posting(lunch, "CREDIT", "asset/wallet", 700000))
            GuestStore(model.backupDb).schedule(DuePlan("اجاره", DueKind.RENT, 750, today.toString(), 3, false))
            val space = requireNotNull(dao.workspace()).id
            for ((title, note) in listOf("ورزش" to "خاطره", "مطالعه" to "فهرست")) {
                model.backupDb.saveWriting(space, null, PrivateWriting(newId(), title = note))
                model.backupDb.editRoutines(space) { it.copy(habits = it.habits + DailyHabit(newId(), title, today.toString())) }
            }
        }
        model.load()
        press("کارها")
        press("یادداشت‌ها و ژورنال")
        find("باز کردن · خاطره")
        press("عادت‌ها و تمرکز")
        find("ثبت امروز · مطالعه")
        checkControls("tasks")
        val rows = visible().filter { SemanticsProperties.ToggleableState in it.config }
        val open = rows.single { "نان" in it.label() }
        val done = rows.single { "شیر" in it.label() }
        assertTrue("عقب‌افتاده" in open.label() && "عقب‌افتاده" !in done.label())
        assertNotEquals(open.config[SemanticsProperties.StateDescription], done.config[SemanticsProperties.StateDescription])

        press("خریدها")
        find("اصلاح درآمد · حقوق")
        press("پشتیبان و بازیابی")
        checkControls("purchases")
        // One stop reads the whole record instead of three loose texts.
        val money = visible().single { "ناهار" in it.label() && SemanticsActions.OnClick !in it.config }
        assertTrue(money.label(), "تومان" in money.label() && "خوراک" in money.label())
        assertTrue(visible().any { "اجاره" in it.label() && "امروز" in it.label() && "1/3" in it.label() })
        val tabs = visible().filter { it.config.getOrNull(SemanticsProperties.Role) == Role.Tab }
        assertEquals(listOf("خریدها"), tabs.filter { it.config[SemanticsProperties.Selected] }.map { it.label() })
        assertEquals(4, tabs.size)

        // Rows that come and go above a panel must not empty its form.
        type("رمز فایل، حداقل ۱۲ نویسه", "synthetic secret")
        press("لغو همهٔ نوبت‌های پرداخت‌نشده · اجاره · " + hamrah.ui.formatDay(today.toString(), true))
        press("حذف")
        closed()
        until("no due rows") { model.home!!.dues.isEmpty() && visible().none { "1/3" in it.label() } }
        assertEquals(16, content("رمز فایل، حداقل ۱۲ نویسه")!!.length)
        find("بررسی پیامک بانکی")
        model.schedule(DuePlan("بیمه", DueKind.RENT, 750, today.toString(), 3, false))
        find("حذف نوبت · بیمه · " + hamrah.ui.formatDay(today.toString(), true))
        assertEquals(16, content("رمز فایل، حداقل ۱۲ نویسه")!!.length)

        press("امروز")
        find("حذف نوبت · بیمه · " + hamrah.ui.formatDay(today.toString(), true))
        checkControls("today")
        press("خریدها")
    }

    private fun deleteMoney() {
        press("اصلاح درآمد · حقوق")
        type("مبلغ", "۱")
        press("حذف درآمد")
        // The question names the saved record, not the half-typed one, and Back returns to the form.
        find("این درآمد حذف شود؟")
        assertTrue(visible().any { it.label() == "حقوق" } && visible().any { "۷۰٬۰۰۰ تومان" in it.label() })
        requireNotNull(dialog()).onBackPressed()
        assertEquals("۱", content("مبلغ"))
        press("حذف درآمد")
        find("این درآمد حذف شود؟")
        press("حذف درآمد")
        closed()
        assertTrue(model.home!!.incomes.isEmpty())
        find("درآمد حذف شد")
    }

    private fun eraseEverything() {
        press("پاک کردن همهٔ داده‌های مهمان")
        press("ادامه")
        // The last button works only after the person marks that nothing can return.
        assertTrue(SemanticsProperties.Disabled in find("برای همیشه پاک کن").config)
        press("انصراف")
        closed()
        assertEquals(2, model.home!!.purchases.size)
        val space = runBlocking { model.backupDb.guest().workspace() }
        press("پاک کردن همهٔ داده‌های مهمان")
        press("ادامه")
        press("می‌دانم که داده‌ها برنمی‌گردد")
        until("an enabled button") { SemanticsProperties.Disabled !in find("برای همیشه پاک کن").config }
        // The file of the cloud account cannot be read, so nobody knows whether it still holds a copy.
        val cloud = File(controller.get().noBackupFilesDir, "cloud-v1.bin").apply { writeText("x") }
        press("برای همیشه پاک کن")
        find("پاک کردن کامل نشد. دوباره انجامش بده.")
        closed()
        assertEquals("The screen shows nothing that is already gone", emptyList<SavedExpense>(), model.home!!.purchases)
        assertTrue(cloud.delete())
        press("پاک کردن همهٔ داده‌های مهمان")
        press("ادامه")
        press("می‌دانم که داده‌ها برنمی‌گردد")
        until("an enabled button") { SemanticsProperties.Disabled !in find("برای همیشه پاک کن").config }
        press("برای همیشه پاک کن")
        find("همهٔ داده‌های مهمان از این دستگاه پاک شد.")
        for (panel in listOf("بررسی پیامک بانکی", "تنظیمات حساب", "پشتیبان و بازیابی")) find(panel)
        closed()
        assertEquals(Home(emptyList(), emptyList(), emptyList(), emptyList()), model.home)
        assertNotEquals(space, runBlocking { model.backupDb.guest().workspace() })
    }
}
