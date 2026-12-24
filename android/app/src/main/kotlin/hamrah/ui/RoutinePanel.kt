package hamrah.ui

import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import hamrah.storage.DailyHabit
import hamrah.storage.FocusCheckpoint
import hamrah.storage.GuestDb
import hamrah.storage.Routines
import hamrah.storage.editRoutines
import hamrah.storage.habitDay
import hamrah.storage.newId
import hamrah.storage.routineState
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@Composable
internal fun RoutinePanel(db: GuestDb, fa: Boolean) {
    val scope = rememberCoroutineScope()
    var opened by remember { mutableStateOf(false) }
    var showHidden by remember { mutableStateOf(false) }
    var workspace by remember(db) { mutableStateOf<String?>(null) }
    var routines by remember(db) { mutableStateOf(Routines()) }
    var title by remember(db) { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    fun t(persian: String, english: String) = if (fa) persian else english
    fun edit(change: (Routines, Long) -> Routines) {
        val owner = workspace ?: return
        if (busy) return
        busy = true
        failed = false
        scope.launch {
            try {
                routines = db.editRoutines(owner) { change(it, System.currentTimeMillis()) }
                now = System.currentTimeMillis()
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
                workspace = db.guest().workspace()?.id
                routines = workspace?.let { db.guest().routineState(it) } ?: Routines()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                failed = true
            }
            while (true) {
                now = System.currentTimeMillis()
                delay(1_000)
            }
        }
    }
    Block {
        TextButton(onClick = { opened = !opened }, enabled = !busy) {
            Text(t("عادت‌ها و تمرکز", "Habits and focus"))
        }
        if (!opened) return@Block
        val day = habitDay(now)
        val date = day.toString()
        val canWrite = workspace != null && !busy
        Text(t("ثبت روزانه بر اساس تاریخ تهران است.", "Daily check-ins use the Tehran date."))
        OutlinedTextField(title, { title = it.take(120) }, singleLine = true,
            label = { Text(t("نام عادت روزانه", "Daily habit name")) })
        Button(enabled = canWrite && title.isNotBlank() && routines.habits.size < 100, onClick = {
            val name = title.trim()
            edit { current, at ->
                require(current.habits.size < 100)
                current.copy(habits = current.habits + DailyHabit(newId(), name, habitDay(at).toString()))
            }
            title = ""
        }) { Text(t("افزودن عادت", "Add habit")) }
        FilterChip(showHidden, { showHidden = !showHidden }, {
            Text(t("دیدن عادت‌های پنهان", "Show hidden habits"))
        })
        for (habit in routines.habits.filter { !it.hidden || showHidden }) {
            key(habit.id) {
                Text(habit.title)
                val missed = habit.missed(day)
                Text(t("روزهای جاافتاده: $missed", "Missed days: $missed"))
                val checkIn = if (date in habit.days) t("امروز ثبت شد", "Checked in today") else t("ثبت امروز", "Check in today")
                val hide = if (habit.hidden) t("نمایش دوباره", "Show again") else t("پنهان کردن", "Hide")
                Button(enabled = canWrite && !habit.hidden && date !in habit.days && date >= habit.anchorDate &&
                    habit.days.size < 3660, onClick = {
                    edit { current, at -> current.copy(habits = current.habits.map {
                        if (it.id == habit.id && !it.hidden) it.check(habitDay(at).toString()) else it
                    }) }
                }, modifier = Modifier.names(checkIn, habit.title)) { Text(checkIn) }
                TextButton(enabled = canWrite, onClick = {
                    edit { current, _ -> current.copy(habits = current.habits.map {
                        if (it.id == habit.id && it.hidden == habit.hidden) it.copy(hidden = !habit.hidden) else it
                    }) }
                }, modifier = Modifier.names(hide, habit.title)) { Text(hide) }
            }
        }
        HorizontalDivider()
        val focus = routines.focus
        val elapsed = (focus?.elapsed(now) ?: 0L) / 1_000
        val clock = String.format(Locale.ROOT, "%02d:%02d:%02d", elapsed / 3_600, elapsed / 60 % 60, elapsed % 60)
        Text(t("زمان تمرکز", "Focus time") + " · " + clock)
        fun transition(action: String) = edit { current, at ->
            if (current.focus != focus) current
            else current.copy(focus = when {
                action == "start" && (focus == null || focus.state == "stopped") ->
                    FocusCheckpoint("running", maxOf(focus?.lastAt ?: 0L, at))
                else -> focus?.change(action, at)
            })
        }
        when (focus?.state) {
            "running" -> Button(enabled = canWrite, onClick = { transition("pause") }) { Text(t("مکث", "Pause")) }
            "paused" -> Button(enabled = canWrite, onClick = { transition("resume") }) { Text(t("ادامه", "Resume")) }
            else -> Button(enabled = canWrite, onClick = { transition("start") }) { Text(t("شروع تمرکز", "Start focus")) }
        }
        if (focus?.state == "running" || focus?.state == "paused")
            TextButton(enabled = canWrite, onClick = { transition("stop") }) { Text(t("پایان", "Stop")) }
        if (failed) Text(t("تغییر ذخیره نشد. دوباره تلاش کنید.", "Could not save the change. Try again."))
    }
}
