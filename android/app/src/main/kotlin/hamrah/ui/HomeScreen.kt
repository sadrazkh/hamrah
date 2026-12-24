package hamrah.ui

import android.icu.text.DateFormat
import android.icu.util.ULocale
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import hamrah.R
import hamrah.assistant.InputKind
import hamrah.composition.GuestModel
import hamrah.finance.Policy
import hamrah.storage.Home
import hamrah.storage.SavedExpense
import hamrah.ui.account.CloudScreen
import java.math.BigInteger
import java.text.NumberFormat
import java.time.LocalDate
import java.time.ZoneId
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.delay

internal val Pine = Color(0xFF124B43)
internal val Mint = Color(0xFFE2F1E9)
internal val Sun = Color(0xFFFFCB79)
internal val Amber = Color(0xFFFFF0D4)
private val Mist = Color(0xFFF4F7F4)
internal val Muted = Color(0xFF4A665F)
internal val Ink = Color(0xFF173B35)
internal val Radius = RoundedCornerShape(20.dp)

internal fun formatDay(iso: String, fa: Boolean): String {
    val day = LocalDate.parse(iso)
    val formatter = DateFormat.getInstanceForSkeleton(
        if (fa) "EEEEdMMMM" else "EEEdMMM",
        ULocale(if (fa) "fa_IR@calendar=persian" else "en")
    )
    return formatter.format(Date.from(day.atTime(12, 0).atZone(ZoneId.systemDefault()).toInstant()))
}

@Composable
internal fun price(value: BigInteger, fa: Boolean): String {
    val tomans = value.mod(BigInteger.TEN) == BigInteger.ZERO
    val unit = stringResource(if (tomans) R.string.toman else R.string.rial)
    val format = NumberFormat.getIntegerInstance(if (fa) Locale.forLanguageTag("fa-IR") else Locale.ENGLISH)
    return format.format(if (tomans) value / BigInteger.TEN else value) + " " + unit
}

@Composable
internal fun Block(color: Color = Color.White, content: @Composable ColumnScope.() -> Unit) {
    Surface(Modifier.fillMaxWidth(), shape = Radius, color = color) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp), content = content)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun Options(options: List<Pair<String, Int>>, selected: String, choose: (String) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        for ((key, label) in options) {
            FilterChip(selected = key == selected, onClick = { choose(key) }, label = { Text(stringResource(label)) })
        }
    }
}

@Composable
internal fun Feedback(vm: GuestModel) {
    if (vm.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
    else if (vm.notice != 0) {
        val error = vm.notice == R.string.failed || vm.notice == R.string.outdated
        val completion = when (vm.notice) {
            R.string.saved_task -> AssistantReply.TASK
            R.string.saved_expense -> AssistantReply.EXPENSE
            R.string.saved_income -> AssistantReply.INCOME
            R.string.saved_both -> AssistantReply.BOTH
            else -> null
        }
        Surface(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite },
            color = if (error) Amber else Mint, shape = Radius) {
            val text = if (completion == null) stringResource(vm.notice)
                else assistantReply(assistantPresentation(), vm.persian, completion)
            Text(text, Modifier.padding(12.dp), color = Ink)
        }
    }
}

@Composable
fun HamrahApp(vm: GuestModel) {
    MaterialTheme(colorScheme = lightColorScheme(
        primary = Pine, onPrimary = Color.White, secondaryContainer = Mint,
        onSecondaryContainer = Pine, surface = Color.White, onSurface = Ink,
        background = Mist, onBackground = Ink, outline = Color(0xFF81968F)
    )) {
        val draft = vm.editor
        var section by rememberSaveable { mutableIntStateOf(0) }
        val home = vm.home
        Column(
            Modifier.fillMaxSize().background(Mist).safeDrawingPadding().imePadding(),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Row(
                Modifier.widthIn(max = 680.dp).fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Image(painterResource(R.drawable.mark), null, Modifier.size(40.dp))
                Column(Modifier.weight(1f)) {
                    Text(stringResource(R.string.app_name), fontSize = 21.sp, fontWeight = FontWeight.Bold, color = Pine)
                    Text(stringResource(if (draft == null && section == 3) R.string.cloud_account else R.string.device),
                        color = Muted, fontSize = 12.sp)
                }
                OutlinedButton(onClick = vm::toggleLanguage) { Text(if (vm.persian) "English" else "فارسی") }
            }
            if (draft != null) {
                BackHandler { if (!vm.busy) vm.keep() }
                key(draft.id) { Editor(vm, draft) }
            } else if (home == null) {
                Box(Modifier.padding(20.dp)) { Feedback(vm) }
                if (!vm.busy) Button(onClick = vm::load) { Text(stringResource(R.string.retry)) }
            } else {
                // Older Android versions finish the activity on back and would drop an unsaved note.
                val activity = LocalActivity.current
                BackHandler(enabled = section == 0 && vm.desk.changed) { activity?.moveTaskToBack(true) }
                BackHandler(enabled = section != 0) { section = 0 }
                key(section) { Overview(vm, home, section) { section = it } }
            }
        }
    }
}

@Composable
private fun Overview(vm: GuestModel, home: Home, section: Int, choose: (Int) -> Unit) {
    val fa = vm.persian
    var editing by remember { mutableStateOf<SavedExpense?>(null) }
    editing?.let { row ->
        Correction(vm, row, home.policy(row.wallet)) { editing = null }
    }
    var today by remember { mutableStateOf(LocalDate.now(ZoneId.of("Asia/Tehran"))) }
    LaunchedEffect(Unit) {
        while (true) {
            today = LocalDate.now(ZoneId.of("Asia/Tehran"))
            delay(30000)
        }
    }
    val focus = LocalFocusManager.current
    val example = stringResource(R.string.example)
    val purchases = remember(home, today, section) {
        if (section == 0) home.purchases.filter { it.businessDate == today.toString() } else home.purchases
    }
    val incomes = remember(home, today, section) {
        if (section == 0) home.incomes.filter { it.businessDate == today.toString() } else home.incomes
    }
    val tasks = remember(home, today, section) {
        if (section == 0) home.tasks.filter { it.day == today.toString() } else home.tasks
    }
    fun total(rows: List<SavedExpense>) = rows.fold(BigInteger.ZERO) { sum, row -> sum + row.amountIrr.toBigInteger() }
    val spent = remember(purchases) { total(purchases) }
    val received = remember(incomes) { total(incomes) }
    Row(Modifier.widthIn(max = 680.dp).fillMaxWidth().padding(horizontal = 12.dp)) {
        listOf(R.string.today, R.string.agenda, R.string.expenses, R.string.cloud_tab).forEachIndexed { index, text ->
            TextButton(
                onClick = { choose(index) }, modifier = Modifier.weight(1f), contentPadding = PaddingValues(2.dp),
                colors = ButtonDefaults.textButtonColors(containerColor = if (section == index) Mint else Color.Transparent)
            ) {
                Text(stringResource(text), fontSize = 13.sp, textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                    fontWeight = if (section == index) FontWeight.Bold else FontWeight.Normal)
            }
        }
    }
    if (section == 3) {
        CloudScreen(vm.account, home, fa)
        return
    }
    LazyColumn(
        Modifier.widthIn(max = 680.dp).fillMaxWidth(), contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item { Feedback(vm) }
        if (section == 1) item { GuestAlertSettings(vm.backupDb, fa) }
        if (section == 1) item { WritingPanel(vm.backupDb, vm.desk, today.toString(), fa) }
        if (section == 1) item { RoutinePanel(vm.backupDb, fa) }
        if (section == 2) {
            dues(vm, home, today.toString(), false)
            item { BankMessage(vm, home, today.toString(), fa) }
            item { AccountSettings(vm, home) }
            item { BackupPanel(vm) }
            item { ProtectionPanel(vm) }
        }
        if (section == 0) {
            item {
                Block(Pine) {
                    Text(formatDay(today.toString(), fa), color = Sun, fontWeight = FontWeight.SemiBold)
                    Text(stringResource(R.string.outflow), color = Color.White)
                    Text(price(spent, fa), fontSize = 28.sp, fontWeight = FontWeight.Bold, color = Color.White)
                    Text(stringResource(R.string.inflow), color = Color.White)
                    Text(price(received, fa), fontSize = 20.sp, fontWeight = FontWeight.Bold, color = Color.White)
                }
            }
            item {
                Block {
                    val presentation = assistantPresentation()
                    AssistantStyle(fa, remaining = tasks.count { !it.done },
                        overdue = home.tasks.count { !it.done && it.day < today.toString() }, presentation = presentation)
                    if (!presentation.hideTools) VoiceInput(fa, vm.message, !vm.busy) { vm.message = it }
                    OutlinedTextField(
                        value = vm.message, onValueChange = { if (it.length <= 2000) vm.message = it },
                        modifier = Modifier.fillMaxWidth(), enabled = !vm.busy, minLines = 2, maxLines = 5,
                        placeholder = { Text(stringResource(R.string.hint)) }, shape = RoundedCornerShape(14.dp)
                    )
                    Options(
                        listOf("AUTO" to R.string.auto, "EXPENSE" to R.string.expense, "INCOME" to R.string.income,
                            "TASK" to R.string.task),
                        vm.mode.name
                    ) { vm.mode = InputKind.valueOf(it) }
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        if (!presentation.hideTools) {
                            TextButton(onClick = { vm.message = example; vm.mode = InputKind.AUTO }, enabled = !vm.busy) {
                                Text(stringResource(R.string.use_example))
                            }
                        }
                        Button(onClick = { focus.clearFocus(); vm.propose() }, enabled = !vm.busy && vm.message.isNotBlank()) {
                            Text(stringResource(R.string.review))
                        }
                    }
                }
            }
            dues(vm, home, today.toString(), true)
            if (home.drafts.isNotEmpty()) item { Heading(R.string.pending) }
            items(home.drafts, key = { it.id }) { draft ->
                Surface(
                    onClick = { vm.open(draft) }, enabled = !vm.busy, shape = Radius, color = Amber,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(Modifier.padding(16.dp)) {
                        Text(draft.capture.text, maxLines = 3)
                        Text(stringResource(R.string.review), color = Pine, fontWeight = FontWeight.Bold)
                    }
                }
            }
            if (home.drafts.isEmpty() && home.tasks.isEmpty() && home.purchases.isEmpty() && home.incomes.isEmpty() && home.dues.isEmpty()) {
                item {
                    Block(Mint) {
                        Heading(R.string.untitled)
                        Text(stringResource(R.string.empty_hint), color = Muted)
                    }
                }
            }
        }
        if (section != 2 && (section == 1 || home.tasks.isNotEmpty())) {
            item { Heading(R.string.agenda) }
            if (home.tasks.isEmpty()) item { Text(stringResource(R.string.no_tasks), color = Muted) }
            items(tasks, key = { it.id }) { task ->
                Surface(shape = Radius, color = Color.White) {
                    Row(
                        Modifier.fillMaxWidth().padding(10.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Checkbox(checked = task.done, enabled = !vm.busy, onCheckedChange = { vm.mark(task.id, it) })
                        Column {
                            Text(task.title, textDecoration = if (task.done) TextDecoration.LineThrough else null)
                            Text(formatDay(task.day, fa) + (task.time?.let { " · $it" } ?: ""), color = Muted)
                        }
                    }
                }
            }
        }
        if (section == 0 && home.tasks.size > tasks.size) {
            item {
                TextButton(onClick = { choose(1) }) { Text(stringResource(R.string.other_days)) }
            }
        }
        if (section != 1 && (section == 2 || purchases.isNotEmpty())) {
            item { Heading(R.string.expenses) }
            if (home.purchases.isEmpty()) item { Text(stringResource(R.string.no_expenses), color = Muted) }
            items(purchases, key = { it.id }) { MoneyRow(it, fa, !vm.busy) { editing = it } }
        }
        if (section != 1 && incomes.isNotEmpty()) {
            item { Heading(R.string.incomes) }
            items(incomes, key = { it.id }) { MoneyRow(it, fa, !vm.busy) { editing = it } }
        }
    }
}

@Composable
private fun MoneyRow(entry: SavedExpense, fa: Boolean, enabled: Boolean, correct: () -> Unit) = Block {
    Text(entry.title, fontWeight = FontWeight.Bold)
    Text(price(entry.amountIrr.toBigInteger(), fa), color = Pine, fontSize = 19.sp)
    Text(listOf(formatDay(entry.businessDate, fa), stringResource(walletName(entry.wallet)),
        stringResource(if (entry.income) R.string.income else categoryName(entry.category))).joinToString(" · "), color = Muted)
    TextButton(onClick = correct, enabled = enabled) { Text(stringResource(R.string.correct)) }
}

@Composable
internal fun Heading(label: Int) {
    Text(stringResource(label), color = Ink, fontSize = 18.sp, fontWeight = FontWeight.Bold)
}

internal fun walletName(id: String) = if (id == "wallet") R.string.cash else R.string.bank
internal fun categoryName(id: String) = when (id) {
    "food" -> R.string.food
    "transport" -> R.string.transit
    "income" -> R.string.income
    else -> R.string.misc
}

@Composable
private fun AccountSettings(vm: GuestModel, home: Home) {
    var expanded by rememberSaveable { mutableStateOf(false) }
    var wallet by rememberSaveable { mutableStateOf("wallet") }
    val current = home.policy(wallet)
    var policy by remember(current) { mutableStateOf(current) }
    val choices = listOf("ALLOW" to R.string.allow, "WARN" to R.string.warn, "BLOCK" to R.string.block)
    OutlinedButton(onClick = { expanded = !expanded }, modifier = Modifier.fillMaxWidth()) {
        Text(stringResource(R.string.wallet_settings))
    }
    if (expanded) Block {
        Options(listOf("wallet" to R.string.cash, "bank" to R.string.bank), wallet) { wallet = it }
        Text(stringResource(R.string.opening))
        Options(
            listOf("unknown" to R.string.unknown_opening, "zero" to R.string.zero_opening),
            if (policy.zeroOpening) "zero" else "unknown"
        ) { policy = policy.copy(zeroOpening = it == "zero") }
        Text(stringResource(R.string.on_unknown))
        Options(choices, policy.unknown.name) { policy = policy.copy(unknown = Policy.valueOf(it)) }
        Text(stringResource(R.string.on_negative))
        Options(choices, policy.negative.name) { policy = policy.copy(negative = Policy.valueOf(it)) }
        Button(onClick = { vm.configure(policy) }, enabled = !vm.busy && policy != current) {
            Text(stringResource(R.string.policy_confirm))
        }
    }
}
