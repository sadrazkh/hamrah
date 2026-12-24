package hamrah.ui.account

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import hamrah.R
import hamrah.composition.AccountModel
import hamrah.storage.Home
import hamrah.sync.CloudState
import hamrah.sync.ReviewItem
import hamrah.ui.*

@Composable
internal fun SelectSources(vm: AccountModel, home: Home) {
    var expanded by remember { mutableStateOf(false) }
    val tasks = home.tasks.count { !it.done }
    val money = home.purchases.size + home.incomes.size
    var includePlans by remember { mutableStateOf(false) }
    var includeTasks by remember(tasks) { mutableStateOf(false) }
    var includeMoney by remember(money) { mutableStateOf(false) }
    if (!expanded) {
        OutlinedButton(onClick = { expanded = true }, modifier = Modifier.fillMaxWidth(), enabled = !vm.busy) {
            Text(stringResource(R.string.cloud_import))
        }
        return
    }
    Block {
        Heading(R.string.cloud_select)
        Text(stringResource(R.string.cloud_scope), color = Muted)
        SourceOption(R.string.cloud_tasks, tasks, includeTasks, !vm.busy) { includeTasks = it }
        SourceOption(R.string.cloud_money, money, includeMoney, !vm.busy) { includeMoney = it }
        Row(Modifier.fillMaxWidth().toggleable(includePlans, !vm.busy, Role.Checkbox) { includePlans = it }
            .heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
            Checkbox(includePlans, null, enabled = !vm.busy)
            Text(stringResource(R.string.import_due_plans), Modifier.padding(horizontal = 10.dp))
        }
        Text(stringResource(R.string.cloud_consent), color = Muted, fontSize = 14.sp)
        Button(onClick = { vm.prepare(includeMoney, includeTasks, includePlans) },
            enabled = !vm.busy && (includeMoney || includeTasks || includePlans), modifier = Modifier.fillMaxWidth()) {
            Text(stringResource(R.string.cloud_preview))
        }
        TextButton(onClick = {
            expanded = false
            includeTasks = false
            includePlans = false
            includeMoney = false
            vm.clearMessages()
        }, enabled = !vm.busy) { Text(stringResource(R.string.cancel)) }
    }
}

@Composable
private fun SourceOption(text: Int, count: Int, checked: Boolean, enabled: Boolean, select: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().toggleable(checked, enabled && count > 0, Role.Checkbox, select)
        .heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
        Checkbox(checked, null, enabled = enabled && count > 0)
        Text(stringResource(text, count), Modifier.padding(horizontal = 10.dp))
    }
}

internal fun suggested(item: ReviewItem) = when (item.classification) {
    "new" -> "create"
    "possibleDuplicate" -> "link"
    else -> "skip"
}

internal fun missingDependencies(items: List<ReviewItem>, choices: Map<String, String>): Boolean =
    items.any { item -> item.kind in setOf("entry", "due_plan") && choices[item.id] == "create" &&
        item.references.any { choices[it] !in setOf("create", "link") } }

private fun policyLabel(policy: String) = when (policy) {
    "allow" -> R.string.allow
    "block" -> R.string.block
    else -> R.string.warn
}

@Composable
private fun ItemSummary(item: ReviewItem, rows: List<ReviewItem>, fa: Boolean) {
    val income = rows.any { it.id in item.references && it.kind == "category" && it.label == "income" }
    val name = when (item.kind) {
        "ledger_account" -> stringResource(walletName(item.label))
        "category" -> stringResource(categoryName(item.label))
        else -> item.label
    }
    val type = when (item.kind) {
        "ledger_account" -> R.string.cloud_wallet
        "category" -> R.string.cloud_category
        "entry" -> if (income) R.string.income else R.string.expense
        "due_plan" -> R.string.import_plan
        else -> R.string.task
    }
    Text(stringResource(type), color = Muted, fontSize = 13.sp)
    if (name.isNotBlank()) Text(name, fontWeight = FontWeight.Bold)
    item.amountIrr?.let { Text(price(it.toBigInteger(), fa), color = Pine, fontSize = 19.sp) }
    item.date?.takeIf { it.isNotBlank() }?.let {
        Text(listOfNotNull(formatDay(it, fa), item.time).joinToString(" · "), color = Muted)
    }
    item.slots.forEachIndexed { index, slot ->
        val state = when (slot[2]) {
            "paid" -> if (fa) "پرداخت‌شده" else "Paid"
            "cancelled" -> if (fa) "لغوشده" else "Cancelled"
            else -> if (fa) "باز" else "Open"
        }
        Text(listOfNotNull((index + 1).toString(), formatDay(slot[1], fa), state, slot.getOrNull(3)).joinToString(" · "))
    }
    if (item.kind == "ledger_account") {
        Text(stringResource(R.string.cloud_rules,
            stringResource(if (item.zeroOpening) R.string.zero_opening else R.string.unknown_opening),
            stringResource(policyLabel(item.unknownPolicy)), stringResource(policyLabel(item.negativePolicy))),
            color = Muted, fontSize = 14.sp)
    }
}

@Composable
internal fun TransferReview(vm: AccountModel, session: CloudState, fa: Boolean, modifier: Modifier) {
    val rows = session.review
    val transferable = session.transferAllowed && rows.all { it.classification == "new" }
    val mode = if (transferable && vm.reviewMode != "merge") "transfer" else "merge"
    val suggestions = remember(rows) { rows.associate { it.id to suggested(it) } }
    val selected = if (mode == "transfer") suggestions else suggestions.mapValues { (id, action) ->
        if (vm.overrides[id] == "skip") "skip" else action
    }
    val reconcile = vm.problem == R.string.cloud_reconcile
    val alert = session.warning.takeUnless { reconcile }
    val pending = session.pending || rows.isEmpty() || reconcile
    val missing = missingDependencies(rows, selected)
    val createCount = selected.values.count { it == "create" }
    val linkCount = selected.values.count { it == "link" }
    LazyColumn(modifier, contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { Block(Pine) { Identity(session) } }
        if (alert != null) {
            item {
                val purchase = rows.find { it.id == alert.sourceId }
                val wallet = rows.find { it.id == alert.accountId }
                Block(Amber) {
                    Heading(if (alert.code == "balance.negative") R.string.negative_title else R.string.warning)
                    if (wallet != null) Text(stringResource(walletName(wallet.label)))
                    if (purchase != null) ItemSummary(purchase, rows, fa)
                    Text(stringResource(R.string.cloud_warning))
                    Button(onClick = vm::acceptWarning, enabled = !vm.busy && purchase?.kind == "entry" &&
                        wallet?.kind == "ledger_account" && wallet.id in purchase.references &&
                        alert.code in setOf("balance.negative", "balance.unknown"),
                        modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.cloud_accept_warning)) }
                    TextButton(onClick = vm::cancelTransfer, enabled = !vm.busy) {
                        Text(stringResource(R.string.cloud_cancel))
                    }
                }
            }
        } else if (pending) {
            item {
                Block(Amber) {
                    Heading(R.string.cloud_pending)
                    Text(stringResource(R.string.cloud_retry_hint))
                    Button(onClick = vm::continueTransfer, enabled = !vm.busy, modifier = Modifier.fillMaxWidth()) {
                        Text(stringResource(R.string.cloud_resume))
                    }
                    TextButton(onClick = vm::cancelTransfer, enabled = !vm.busy) { Text(stringResource(R.string.cloud_cancel)) }
                }
            }
        } else {
            item {
                Block(Mint) {
                    Heading(R.string.cloud_review)
                    if (transferable) {
                        Options(listOf("transfer" to R.string.cloud_transfer, "merge" to R.string.cloud_merge), mode) {
                            vm.chooseMode(it)
                        }
                    }
                    Text(stringResource(if (mode == "transfer") R.string.cloud_transfer_hint else R.string.cloud_merge_hint))
                    if (session.excluded > 0) Text(stringResource(R.string.cloud_excluded, session.excluded))
                    TextButton(onClick = vm::cancelTransfer, enabled = !vm.busy) { Text(stringResource(R.string.cloud_cancel)) }
                }
            }
            items(rows, key = { it.id }) { row ->
                val suggested = suggestions.getValue(row.id)
                Block(if (suggested == "skip") Amber else androidx.compose.ui.graphics.Color.White) {
                    ItemSummary(row, rows, fa)
                    if (row.kind == "entry") {
                        val details = rows.filter { it.id in row.references }.map {
                            stringResource(if (it.kind == "ledger_account") walletName(it.label) else categoryName(it.label))
                        }
                        if (details.isNotEmpty()) Text(details.joinToString(" · "), color = Muted)
                    }
                    when {
                        suggested == "skip" -> Text(stringResource(R.string.cloud_conflict))
                        mode == "transfer" -> Text(stringResource(R.string.cloud_create), color = Pine)
                        else -> {
                            if (suggested == "link") Text(stringResource(R.string.cloud_duplicate), color = Muted)
                            Options(listOf(suggested to if (suggested == "link") R.string.cloud_link else R.string.cloud_create,
                                "skip" to R.string.cloud_skip), selected.getValue(row.id)) { action ->
                                vm.chooseAction(row.id, action)
                            }
                        }
                    }
                }
            }
            item {
                Block {
                    Text(stringResource(R.string.cloud_count, createCount, linkCount, rows.size - createCount - linkCount),
                        fontWeight = FontWeight.SemiBold)
                    if (missing) Text(stringResource(R.string.cloud_dependencies), color = MaterialTheme.colorScheme.error)
                    Button(onClick = { vm.submit(selected, mode) }, modifier = Modifier.fillMaxWidth(),
                        enabled = !vm.busy && !missing && createCount + linkCount > 0) {
                        Text(stringResource(R.string.cloud_confirm))
                    }
                    TextButton(onClick = vm::cancelTransfer, enabled = !vm.busy) { Text(stringResource(R.string.cloud_cancel)) }
                }
            }
        }
        item { TextButton(onClick = vm::signOut, enabled = !vm.busy) { Text(stringResource(R.string.cloud_logout)) } }
    }
}
