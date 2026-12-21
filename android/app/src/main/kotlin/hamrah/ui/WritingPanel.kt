package hamrah.ui

import androidx.compose.material3.*
import androidx.compose.runtime.*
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

@Composable
internal fun WritingPanel(db: GuestDb, today: String, fa: Boolean) {
    val scope = rememberCoroutineScope()
    var space by remember(db) { mutableStateOf<String?>(null) }
    var opened by remember(space) { mutableStateOf(false) }
    var rows by remember(space) { mutableStateOf(emptyList<PrivateWriting>()) }
    var active by remember(space) { mutableStateOf<PrivateWriting?>(null) }
    var before by remember(space) { mutableStateOf<PrivateWriting?>(null) }
    var tab by remember(space) { mutableStateOf(0) }
    var purge by remember(space) { mutableStateOf<String?>(null) }
    var busy by remember(space) { mutableStateOf(false) }
    var failed by remember(space) { mutableStateOf(false) }
    fun t(a: String, b: String) = if (fa) a else b
    fun start(journal: Boolean) {
        before = null
        active = PrivateWriting(newId(), day = today.takeIf { journal })
    }
    fun save(previous: PrivateWriting?, next: PrivateWriting?) {
        if (busy) return
        busy = true
        failed = false
        scope.launch {
            try {
                db.saveWriting(requireNotNull(space), previous, next)
                rows = db.readWriting()
                active = null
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
            try { space = db.guest().workspace()?.id; rows = db.readWriting() }
            catch (e: CancellationException) { throw e }
            catch (_: Exception) { failed = true }
        }
    }
    Block {
        TextButton(enabled = !busy, onClick = {
            opened = !opened
            if (!opened) { active = null; before = null; rows = emptyList() }
        }) { Text(t("یادداشت‌ها و ژورنال", "Notes and journal")) }
        if (!opened) return@Block
        Text(t("نوشته‌ها در همین فضای مهمان می‌مانند.", "Writings stay in this guest space."))
        TextButton(enabled = !busy && space != null, onClick = { start(false) }) { Text(t("یادداشت جدید", "New note")) }
        TextButton(enabled = !busy && space != null, onClick = { start(true) }) { Text(t("ژورنال جدید", "New journal entry")) }
        active?.let { row ->
            OutlinedTextField(row.title, { active = row.copy(title = it.take(120)) },
                label = { Text(t("عنوان نوشته", "Writing title")) }, singleLine = true)
            OutlinedTextField(row.body, { active = row.copy(body = it.take(4000)) },
                label = { Text(t("متن نوشته", "Writing body")) }, maxLines = 5)
            row.day?.let { date ->
                OutlinedTextField(date, { active = row.copy(day = it.take(10)) },
                    label = { Text(t("تاریخ ژورنال (YYYY-MM-DD)", "Journal date (YYYY-MM-DD)")) }, singleLine = true)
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
                })
                TextButton(onClick = { active = row.copy(checklist = row.checklist.filterIndexed { i, _ -> i != index }) }) {
                    Text(t("حذف مورد", "Remove item"))
                }
            }
            TextButton(enabled = row.checklist.size < 20, onClick = {
                active = row.copy(checklist = row.checklist + WritingLine("", false))
            }) { Text(t("افزودن مورد چک‌لیست", "Add checklist item")) }
            Button(enabled = !busy && row.title.isNotBlank(), onClick = {
                save(before, row.copy(title = row.title.trim(), tags = row.tags.map(String::trim).filter(String::isNotEmpty),
                    checklist = row.checklist.filter { it.text.isNotBlank() }))
            }) { Text(t("ذخیرهٔ نوشته", "Save writing")) }
            TextButton(enabled = !busy, onClick = { active = null }) { Text(t("انصراف", "Cancel")) }
        }
        if (failed) Text(t("نوشته ذخیره نشد. دوباره بررسی کنید.", "Writing could not be saved. Check it and try again."))
        Select(listOf("0" to t("فعال", "Active"), "1" to t("پنهان", "Hidden"), "2" to t("سطل زباله", "Trash")),
            tab.toString()) { tab = it.toInt(); active = null; purge = null }
        for (row in rows.filter {
            if (tab == 2) it.trashedAt != null else it.trashedAt == null && it.hidden == (tab == 1)
        }) {
            HorizontalDivider()
            Text(row.title)
            row.day?.let { Text(it) }
            if (tab == 2) {
                TextButton(enabled = !busy, onClick = { save(row, row.copy(trashedAt = null)) }) { Text(t("بازیابی", "Restore")) }
                TextButton(enabled = !busy, onClick = { if (purge == row.id) save(row, null) else purge = row.id }) {
                    Text(if (purge == row.id) t("تأیید حذف دائمی", "Confirm permanent removal") else t("حذف دائمی", "Remove permanently"))
                }
            } else {
                TextButton(enabled = !busy, onClick = { before = row; active = row }) { Text(t("باز کردن", "Open")) }
                TextButton(enabled = !busy, onClick = { save(row, row.copy(hidden = !row.hidden)) }) {
                    Text(if (row.hidden) t("نمایش دوباره", "Show again") else t("پنهان کردن", "Hide"))
                }
                TextButton(enabled = !busy, onClick = { save(row, row.copy(trashedAt = archiveTime.format(Instant.now()))) }) {
                    Text(t("انتقال به سطل", "Move to trash"))
                }
            }
        }
    }
}
