package hamrah.ui

import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import hamrah.storage.GuestDb
import hamrah.storage.PrivateWriting
import hamrah.storage.WritingLine
import hamrah.storage.newId
import hamrah.storage.readWriting
import hamrah.storage.saveWriting
import hamrah.ui.account.Select
import java.time.Instant
import java.time.format.DateTimeFormatterBuilder
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

private val archiveTime = DateTimeFormatterBuilder().appendInstant(3).toFormatter()

/** Owned by the view model. Losing typed text because the panel left the screen is a defect. */
internal class WritingDesk {
    var opened by mutableStateOf(false)
    var active by mutableStateOf<PrivateWriting?>(null)
    /** The stored version being edited, or null for a new writing. */
    var before: PrivateWriting? = null
        private set
    private var opening: PrivateWriting? = null
    var space: String? = null
    val changed get() = active != opening
    fun edit(row: PrivateWriting, stored: PrivateWriting?) { before = stored; opening = row; active = row }
    fun clear() { before = null; opening = null; active = null }
}

@Composable
internal fun WritingPanel(db: GuestDb, desk: WritingDesk, today: String, fa: Boolean) {
    val scope = rememberCoroutineScope()
    var space by remember(db) { mutableStateOf<String?>(null) }
    var opened by desk::opened
    var active by desk::active
    var rows by remember(db) { mutableStateOf(emptyList<PrivateWriting>()) }
    var leaving by remember { mutableStateOf(false) }
    var tab by remember(db) { mutableStateOf(0) }
    var purge by remember(db) { mutableStateOf<String?>(null) }
    var busy by remember(db) { mutableStateOf(false) }
    var failed by remember(db) { mutableStateOf(false) }
    fun t(a: String, b: String) = if (fa) a else b
    fun start(journal: Boolean) = desk.edit(PrivateWriting(newId(), day = today.takeIf { journal }), null)
    fun save(previous: PrivateWriting?, next: PrivateWriting?) {
        if (busy) return
        busy = true
        failed = false
        scope.launch {
            try {
                db.saveWriting(requireNotNull(space), previous, next)
                rows = db.readWriting()
                // Hiding or restoring another note must not discard the one being edited.
                if (active?.id == (next ?: previous)?.id) desk.clear()
                purge = null
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                failed = true
            } finally { busy = false }
        }
    }
    LaunchedEffect(opened, db) {
        if (opened) {
            try {
                val current = db.guest().workspace()?.id
                // A restored backup replaces the space. Its predecessor's draft must not be saved into it.
                if (desk.space != null && desk.space != current) desk.clear()
                desk.space = current
                space = current
                rows = db.readWriting()
            }
            catch (e: CancellationException) { throw e }
            catch (_: Exception) { failed = true }
        }
    }
    fun close() {
        if (desk.changed && !leaving) { leaving = true; return }
        leaving = false
        desk.clear()
    }
    LaunchedEffect(active) { leaving = false }
    Block {
        TextButton(enabled = !busy, onClick = {
            if (opened) close()
            if (active == null) opened = !opened
            if (!opened) rows = emptyList()
        }) { Text(t("یادداشت‌ها و ژورنال", "Notes and journal")) }
        if (!opened) return@Block
        Text(t("نوشته‌ها در همین فضای مهمان می‌مانند.", "Writings stay in this guest space."))
        TextButton(enabled = !busy && space != null && !desk.changed, onClick = { start(false) }) { Text(t("یادداشت جدید", "New note")) }
        TextButton(enabled = !busy && space != null && !desk.changed, onClick = { start(true) }) { Text(t("ژورنال جدید", "New journal entry")) }
        active?.let { row ->
            OutlinedTextField(row.title, { active = row.copy(title = it.take(120)) },
                label = { Text(t("عنوان نوشته", "Writing title")) }, singleLine = true)
            OutlinedTextField(row.body, { active = row.copy(body = it.take(4000)) },
                label = { Text(t("متن نوشته", "Writing body")) }, maxLines = 5)
            row.day?.let { date ->
                DateField(date, fa, name = t("تاریخ ژورنال", "Journal date")) { active = row.copy(day = it) }
            }
            OutlinedTextField(row.tags.joinToString(","), { input ->
                active = row.copy(tags = input.split(',').take(10).map { it.take(30) })
            }, label = { Text(t("برچسب‌ها با ویرگول انگلیسی", "Tags separated by commas")) }, singleLine = true)
            row.checklist.forEachIndexed { index, line ->
                fun change(value: WritingLine) {
                    active = row.copy(checklist = row.checklist.mapIndexed { i, other -> if (i == index) value else other })
                }
                OutlinedTextField(line.text, { change(line.copy(text = it.take(200))) }, singleLine = true,
                    label = { Text(t("متن مورد چک‌لیست", "Checklist item")) })
                FilterChip(line.done, { change(line.copy(done = !line.done)) }, {
                    Text(t("انجام شد", "Done"))
                }, Modifier.names(t("انجام شد", "Done"), "${index + 1} · ${line.text}"))
                TextButton(onClick = { active = row.copy(checklist = row.checklist.filterIndexed { i, _ -> i != index }) },
                    modifier = Modifier.names(t("حذف مورد", "Remove item"), "${index + 1} · ${line.text}")) {
                    Text(t("حذف مورد", "Remove item"))
                }
            }
            TextButton(enabled = row.checklist.size < 20, onClick = {
                active = row.copy(checklist = row.checklist + WritingLine("", false))
            }) { Text(t("افزودن مورد چک‌لیست", "Add checklist item")) }
            Button(enabled = !busy && row.title.isNotBlank(), onClick = {
                save(desk.before, row.copy(title = row.title.trim(), tags = row.tags.map(String::trim).filter(String::isNotEmpty),
                    checklist = row.checklist.filter { it.text.isNotBlank() }))
            }) { Text(t("ذخیرهٔ نوشته", "Save writing")) }
            if (leaving && desk.changed) Text(t("این نوشته ذخیره نشده است. برای دور ریختن آن دوباره بزنید.",
                "This writing is not saved. Tap again to discard it."))
            TextButton(enabled = !busy, onClick = ::close) {
                Text(if (leaving && desk.changed) t("دور ریختن نوشته", "Discard writing") else t("انصراف", "Cancel"))
            }
        }
        if (failed) Text(t("نوشته ذخیره نشد. دوباره بررسی کنید.", "Writing could not be saved. Check it and try again."))
        Select(listOf("0" to t("فعال", "Active"), "1" to t("پنهان", "Hidden"), "2" to t("سطل زباله", "Trash")),
            tab.toString()) { tab = it.toInt(); purge = null }
        for (row in rows.filter {
            if (tab == 2) it.trashedAt != null else it.trashedAt == null && it.hidden == (tab == 1)
        }) {
            HorizontalDivider()
            Text(row.title)
            row.day?.let { Text(shownDay(it, fa)) }
            @Composable fun Action(name: String, enabled: Boolean = !busy, act: () -> Unit) =
                TextButton(act, Modifier.names(name, row.title), enabled) { Text(name) }
            if (tab == 2) {
                Action(t("بازیابی", "Restore")) { save(row, row.copy(trashedAt = null)) }
                Action(if (purge == row.id) t("تأیید حذف دائمی", "Confirm permanent removal") else t("حذف دائمی", "Remove permanently")) {
                    if (purge == row.id) save(row, null) else purge = row.id
                }
            } else {
                Action(t("باز کردن", "Open"), !busy && !desk.changed) { desk.edit(row, row) }
                Action(if (row.hidden) t("نمایش دوباره", "Show again") else t("پنهان کردن", "Hide")) { save(row, row.copy(hidden = !row.hidden)) }
                Action(t("انتقال به سطل", "Move to trash")) { save(row, row.copy(trashedAt = archiveTime.format(Instant.now()))) }
            }
        }
    }
}
