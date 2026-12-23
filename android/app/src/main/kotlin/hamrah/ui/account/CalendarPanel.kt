package hamrah.ui.account

import androidx.compose.material3.*
import androidx.compose.runtime.*
import hamrah.R
import hamrah.composition.AccountModel
import hamrah.sync.*
import hamrah.ui.Block
import java.time.LocalDate
import java.time.ZoneId

@Composable
internal fun CalendarPanel(vm: AccountModel, state: CloudState, review: CalendarReview, fa: Boolean) {
    var expanded by remember(review.scope) { mutableStateOf(false) }
    var hidden by remember(review.scope) { mutableStateOf(emptySet<String>()) }
    val enabled = !vm.busy && !vm.deferWrites && !state.taskPending && !state.hasQueue &&
        !state.finance.pending && state.edits.isEmpty() && !state.pending
    val cards = review.cards.filterNot { it.id in hidden }
    OutlinedButton(onClick = { expanded = !expanded }) {
        Text((if (fa) "بازه‌های تقویم" else "Calendar blocks") + if (cards.isEmpty()) "" else " (${cards.size})")
    }
    if (!expanded) return
    cards.forEach { card ->
        Block {
            val b = card.block
            Text(b.title)
            Text(if (fa) "فقط همین بازه · یادآوری کار تغییری نمی‌کند" else "This block only · Task reminders unchanged")
            Text(b.zone.id)
            Text((if (fa) "فعلی " else "Current ") + b.range.label(b.zone))
            Text((if (fa) "پیشنهاد " else "Proposed ") + card.target.label(b.zone))
            Button(enabled = enabled, onClick = { vm.run(R.string.cloud_moved) { applyCard(review, card) } }) {
                Text(if (fa) "تأیید همین جابه‌جایی" else "Confirm this move")
            }
            TextButton(onClick = { hidden = hidden + card.id }) {
                Text(if (fa) "فعلاً رد کن" else "Dismiss for now")
            }
        }
    }
    var selected by remember(review.scope) { mutableStateOf<String?>(null) }
    review.blocks.sortedBy { it.range.start }.forEach { b ->
        key(b.id) {
            Block {
                Text(b.title)
                Text(b.range.label(b.zone) + " · " + b.zone.id)
                if (b.locked) Text(if (fa) "قفل شده" else "Locked")
                else TextButton(onClick = { selected = if (selected == b.id) null else b.id }) {
                    Text(if (fa) "پیشنهاد زمان آزاد همان روز" else "Find time that day")
                }
                if (selected == b.id) {
                    var from by remember { mutableStateOf("08:00") }
                    var until by remember { mutableStateOf("18:00") }
                    OutlinedTextField(from, { from = it }, singleLine = true, label = { Text(if (fa) "از ساعت" else "From") })
                    OutlinedTextField(until, { until = it }, singleLine = true, label = { Text(if (fa) "تا ساعت" else "Until") })
                    val candidates = review.suggestions(b, from, until)
                    if (candidates.isEmpty()) Text(if (fa) "زمان مناسب پیدا نشد" else "No eligible time")
                    candidates.forEach { target ->
                        OutlinedButton(enabled = enabled, onClick = {
                            vm.run(onSuccess = { selected = null }) { proposeBlock(review, b, target) }
                        }) { Text((if (fa) "پیش‌نمایش " else "Preview ") + target.label(b.zone)) }
                    }
                }
            }
        }
    }
    Block {
        var title by remember(review.scope) { mutableStateOf("") }
        var date by remember { mutableStateOf(LocalDate.now(ZoneId.of("Asia/Tehran")).toString()) }
        var start by remember { mutableStateOf("") }
        var end by remember { mutableStateOf("") }
        Text(if (fa) "بازهٔ جدید به وقت تهران" else "New block · Asia/Tehran")
        OutlinedTextField(title, { title = it }, singleLine = true, label = { Text(if (fa) "عنوان" else "Title") })
        OutlinedTextField(date, { date = it }, singleLine = true, label = { Text(if (fa) "تاریخ میلادی" else "Date (YYYY-MM-DD)") })
        OutlinedTextField(start, { start = it }, singleLine = true, label = { Text(if (fa) "شروع (۰۹:۰۰)" else "Start (09:00)") })
        OutlinedTextField(end, { end = it }, singleLine = true, label = { Text(if (fa) "پایان (۱۰:۰۰)" else "End (10:00)") })
        val range = tehranRange(date, start, end)
        if (range != null && !review.free(range)) Text(if (fa) "تداخل زمانی" else "Time conflict")
        Button(enabled = enabled && title.trim().length in 1..240 && range != null && review.free(range),
            onClick = {
                val name = title
                if (range != null) vm.run(onSuccess = { title = "" }) { addBlock(review, name, range) }
            }) { Text(if (fa) "ثبت بازه" else "Create block") }
    }
}
