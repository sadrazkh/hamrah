package hamrah.sync

import hamrah.R
import hamrah.storage.newId
import java.math.BigInteger
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import org.json.JSONArray
import org.json.JSONObject

data class FinanceAccount(val id: String, val name: String, val kind: String,
                          val net: BigInteger = BigInteger.ZERO, val known: Boolean = false, val policy: CloudPolicy? = null,
                          val postingAccount: String = id)
data class FinanceEntry(val id: String, val root: String, val version: String, val kind: String, val date: String,
                        val title: String, val amount: BigInteger, val accounts: String)
data class FinanceReview(val id: String, val code: String, val wallet: String, val summary: String)
data class CloudFinanceState(
    val accounts: List<FinanceAccount> = emptyList(),
    val categories: List<FinanceAccount> = emptyList(),
    val entries: List<FinanceEntry> = emptyList(),
    val pending: Boolean = false, val review: FinanceReview? = null,
    val epoch: String = "", val lines: List<FinanceLine> = emptyList(),
    val dues: List<CloudDue> = emptyList(), val obligations: List<CloudObligation> = emptyList(),
    val savings: List<CloudSaving> = emptyList()
)

internal fun CloudSession.financeState(): CloudFinanceState {
    val ledger = replica.ledger()
    val intent = financeIntent ?: return ledger
    val review = intent.optJSONObject("warning")?.let { warning ->
        FinanceReview(intent.getString("operationId"), warning.getString("code"),
            ledger.accounts.firstOrNull { it.id == warning.str("accountId") }?.name.orEmpty(),
            intent.getString("summary"))
    }
    return ledger.copy(pending = true, review = review)
}

internal fun JSONObject.ledger(): CloudFinanceState {
    val accounts = visible("ledger_account")
    val policies = visible("balance_policy").entries.associateBy { it.value.getString("accountId") }
    val lines = visible("posting").values
    val totals = mutableMapOf<String, BigInteger>()
    for (line in lines) {
        val account = line.getString("accountId")
        val amount = line.getString("amount").toBigInteger()
        totals[account] = (totals[account] ?: BigInteger.ZERO) +
            if (line.getString("side") == "debit") amount else -amount
    }
    val wallets = accounts.mapNotNull { (id, value) ->
        val kind = value.getString("kind")
        if (kind !in setOf("cash", "bank")) return@mapNotNull null
        val policy = policies[id]
        val known = policy?.value?.str("openingState") in setOf("zero", "posted")
        val settings = policy?.let { (policyId, row) ->
            val unknown = row.str("unknownPolicy") ?: return@let null
            val negative = row.str("negativePolicy") ?: return@let null
            val version = row.str("_version") ?: return@let null
            CloudPolicy(policyId, version, unknown, negative, known, row.str("openingDate"))
        }
        FinanceAccount(id, value.getString("name"), kind, totals[id] ?: BigInteger.ZERO, known, settings)
    }.sortedBy { it.name }
    val categories = visible("category").mapNotNull { (id, value) ->
        val type = accounts[value.str("accountId")]?.str("accountClass") ?: return@mapNotNull null
        FinanceAccount(id, value.getString("title"), type, postingAccount = value.getString("accountId"))
    }.sortedBy { it.name }
    val entries = visible("entry")
    val reversed = entries.values.mapNotNullTo(hashSetOf()) { it.str("reversesId") }
    val postings = lines.groupBy { it.getString("entryId") }
    val allocated = visible("obligation_allocation").values.mapNotNullTo(hashSetOf()) { it.str("entryId") }
    val history = entries.mapNotNull { (id, entry) ->
        if (id in reversed || entry.str("reversesId") != null) return@mapNotNull null
        val legs = postings[id]?.sortedBy { it.getInt("lineNo") } ?: return@mapNotNull null
        FinanceEntry(id, entry.str("rootEntryId") ?: id, entry.str("chainVersion") ?: "1",
            entry.getString("kind"), entry.getString("businessDate"), entry.str("description").orEmpty(),
            legs.first().getString("amount").toBigInteger(),
            (if (id in allocated) listOf(legs.first(), legs.last()) else legs.take(2)).asReversed().mapNotNull { accounts[it.str("accountId")]?.str("name") }.joinToString(" → "))
    }.sortedWith(compareByDescending<FinanceEntry> { it.date }.thenByDescending { it.id })
    val movements = lines.mapNotNull { p ->
        val id = p.getString("accountId")
        val account = accounts[id] ?: return@mapNotNull null
        val date = entries[p.getString("entryId")]?.str("businessDate") ?: return@mapNotNull null
        val amount = p.getString("amount").toBigInteger()
        FinanceLine(id, account.getString("name"), account.str("accountClass").orEmpty(), date,
            if (p.getString("side") == "debit") amount else -amount)
    }
    return CloudFinanceState(wallets, categories, history, epoch = str("epoch").orEmpty(), lines = movements,
        dues = openDues(), obligations = obligations(), savings = savings())
}

internal fun financeAmount(input: String, toman: Boolean, zero: Boolean): String? {
    val digits = input.trim()
    if (digits.isEmpty() || digits.length > 19 || !digits.all { it.isDigit() }) return null
    val irr = digits.map { it.digitToInt() }.joinToString("").toBigInteger() *
        if (toman) BigInteger.TEN else BigInteger.ONE
    return irr.takeIf { (zero || it.signum() > 0) && it.bitLength() <= 63 }?.toString()
}

private val tehran = ZoneId.of("Asia/Tehran")

/** The server derives the business date from the instant. An earlier [day] has no known hour, so use noon of that day. */
internal fun financeCommand(type: String, payload: JSONObject, entry: FinanceEntry? = null,
                            now: Instant = Instant.now(), day: LocalDate? = null): JSONObject {
    if (entry != null) payload.put("effectiveEntryId", entry.id)
    if (type !in setOf("CancelEntry", "ReverseObligation")) payload.put("currency", "IRR")
    if (type == "CreateAccount" && payload.has("openingAmount"))
        payload.put("openingDate", now.atZone(tehran).toLocalDate().toString())
    if (type in setOf("Transfer", "RecordExpense", "RecordIncome", "SettleDue", "OpenObligation", "SettleObligation"))
        payload.put("occurredAt", (if (day == null || day == now.atZone(tehran).toLocalDate()) now
            else day.atTime(12, 0).atZone(tehran).toInstant()).toString()).put("timeZone", "Asia/Tehran")
    return JSONObject().put("type", type).put("operationId", newId()).put("entityId", entry?.root ?: newId())
        .put("baseVersion", entry?.version ?: JSONObject.NULL).put("payload", payload)
}

internal fun financeProblem(code: String?): Int? = when (code) {
    "finance.pending" -> R.string.finance_pending
    "finance.conflict" -> R.string.finance_conflict
    "finance.rejected" -> R.string.finance_rejected
    "finance.blocked" -> R.string.finance_blocked
    else -> null
}

private fun CloudSession.financeScope(session: CloudState) {
    if (!signedIn || root.getJSONObject("session").str("origin") != session.origin ||
        owner != session.ownerId || workspace != session.workspaceId || epoch != session.finance.epoch ||
        revision != session.revision) throw CloudError("finance.conflict")
    if (queue != null) throw CloudError("guest.review_required")
    if (taskIntent != null) throw CloudError("task.pending")
}

internal suspend fun CloudClient.postFinance(session: CloudState, command: JSONObject, summary: String, defer: Boolean = false) = run {
    financeScope(session)
    if (defer && command.str("type") in dueCommands + obligationCommands) throw CloudError("finance.conflict")
    if (financeIntent != null || command.has("warnings")) throw CloudError("finance.pending")
    if (defer) enqueueFinance(command, summary)
    else {
        if (outbox.length() != 0) throw CloudError("edit.busy")
        sendFinance(command, summary)
    }
    state()
}

internal suspend fun CloudClient.reviewFinance(session: CloudState, review: FinanceReview, accept: Boolean) = run {
    val intent = financeIntent ?: throw CloudError("finance.conflict")
    val warning = intent.optJSONObject("warning") ?: throw CloudError("finance.pending")
    if (intent.str("operationId") != review.id) throw CloudError("finance.conflict")
    if (!accept) {
        financeIntent = null
        save()
    } else {
        financeScope(session)
        if (intent.str("epoch") != epoch || warning.str("observedRevision") != revision.toString())
            throw CloudError("finance.conflict")
        val command = JSONObject(intent.getString("command")).put("operationId", newId())
            .put("warnings", JSONArray().put(warning))
        sendFinance(command, intent.getString("summary"), intent.optJSONObject("deferred"))
    }
    state()
}

internal fun CloudSession.sendFinance(
    command: JSONObject, summary: String, reviewed: JSONObject? = null, canContinue: () -> Boolean = { true }
) {
    val commands = api("capabilities").getJSONArray("supportedCommands")
    // Leave the proposal waiting if the job lost consent while checking support.
    if (!canContinue()) return
    val operation = command.getString("operationId")
    if ((0 until commands.length()).none { commands.getString(it) == command.getString("type") }) {
        outbox.optJSONObject(operation)?.let {
            it.put("reason", "inspect")
            save()
        }
        throw CloudError("unsupported")
    }
    // A warning approval is a new operation. Keep its original review metadata on uncertain delivery.
    val pending = if (reviewed == null) outbox.remove(operation) as? JSONObject else
        JSONObject(reviewed.toString()).put("command", JSONObject(command.toString()))
    financeIntent = JSONObject().put("operationId", command.getString("operationId"))
        .put("deferred", pending)
        .put("epoch", epoch).put("command", command.toString()).put("summary", summary)
    save()
    val result = api("sync/push", JSONObject().put("workspaceId", workspace).put("epoch", epoch)
        .put("schemaVersion", 1).put("commands", JSONArray().put(command)))
    finishFinance(result.getJSONArray("results").objects().singleOrNull() ?: throw CloudError("finance.pending"))
}

internal fun CloudSession.resolveFinance() {
    val intent = financeIntent ?: throw CloudError("finance.conflict")
    val id = identifier(intent.getString("operationId"))
    val receipt = try {
        api("sync/receipts/$id?workspaceId=$workspace")
    } catch (e: CloudError) {
        if (e.code != "receipt.missing") throw e
        null
    }
    finishFinance(receipt)
}

private fun CloudSession.finishFinance(receipt: JSONObject?) {
    val intent = financeIntent ?: throw CloudError("finance.pending")
    val command = JSONObject(intent.getString("command"))
    if (receipt != null && receipt.str("operationId") != intent.str("operationId")) throw CloudError("finance.pending")
    refreshReplica()
    if (intent.str("epoch") != epoch) return holdAfterRestore(intent, command, receipt)
    val error = when {
        receipt == null -> "finance.conflict"
        command.str("type") in savingCommands && receipt.str("status") == "accepted" -> {
            if (!replica.matchesSaving(command, receipt)) throw CloudError("finance.pending")
            null
        }
        command.str("type") in savingCommands -> "finance.conflict"
        receipt.str("status") == "accepted" && command.str("type") == CONFIRM_CHANGES -> {
            if (!replica.matchesChangeReceipt(command, receipt, epoch, revision)) throw CloudError("finance.pending")
            null
        }
        receipt.str("status") == "accepted" -> {
            val entity = command.getString("entityId")
            val kind = when (command.str("type")) {
                in obligationCommands -> "obligation"
                in dueCommands -> "due_slot"
                "ConfirmDraftItems" -> "capture"
                "CreateAccount" -> "ledger_account"
                "SetBalancePolicy" -> "balance_policy"
                else -> "entry"
            }
            if (receipt.str("entityId") != entity || receipt.str("epoch") != epoch ||
                (receipt.str("revision")?.toLongOrNull() ?: 0L) !in 1L..revision ||
                replica.optJSONObject(kind)?.has(entity) != true) throw CloudError("finance.pending")
            if (kind == "obligation") {
                if (!replica.matchesObligation(command, receipt)) throw CloudError("finance.pending")
                null
            } else if (kind == "due_slot") {
                if (replica.matchesDue(command, receipt)) null
                else if (command.str("type") == "DeferDue" &&
                    receipt.optLong("entityVersion") == command.getLong("baseVersion") + 1 &&
                    (replica.visible(kind)[entity]?.optLong("_version") ?: 0) > receipt.getLong("entityVersion"))
                    "finance.conflict" // A later edit superseded the accepted date before receipt recovery.
                else throw CloudError("finance.pending")
            } else if (kind == "capture") {
                val rows = replica.visible("draft_item")
                val selected = command.getJSONObject("payload").getJSONArray("items").objects()
                if (selected.any { item ->
                    val row = rows[item.getString("itemId")]
                    row?.str("captureId") != entity || row.str("state") != "used" ||
                        row.str("_version")?.toLongOrNull() != item.getLong("version") + 1
                }) "finance.conflict" else null
            } else if (kind == "balance_policy") {
                val expected = (command.getString("baseVersion").toLong() + 1L).toString()
                if (receipt.str("entityVersion") != expected ||
                    replica.visible(kind)[entity]?.str("_version") != expected) "finance.conflict" else null
            } else null
        }
        receipt.str("status") == "needsConfirmation" -> {
            val warning = receipt.getJSONObject("warning")
            val account = warning.str("accountId")
            if ((command.str("type") != CONFIRM_CHANGES || replica.matchesChangeWarning(command, account)) &&
                (command.str("type") != "ConfirmDraftItems" || replica.matchesDraftWarning(command, account)) &&
                (command.str("type") !in obligationCommands || replica.matchesObligationWarning(command, account)) &&
                (command.str("type") !in dueCommands || command.str("type") == "SettleDue" &&
                    command.getJSONObject("payload").str("accountId") == account &&
                    replica.openDues().any { it.id == command.str("entityId") &&
                        it.amount.toString() == command.getJSONObject("payload").str("amount") }) &&
                warning.str("code") in setOf("balance.negative", "balance.unknown") &&
                warning.str("observedRevision") == revision.toString() &&
                replica.visible("balance_policy").values.any {
                    it.str("accountId") == account && it.str("_version") == warning.str("policyVersion")
                }) {
                intent.put("warning", warning)
                save()
                return
            }
            "finance.conflict"
        }
        receipt.str("status") == "conflict" || receipt.str("code") == "warning.stale" -> "finance.conflict"
        receipt.str("status") == "rejected" ->
            if (receipt.str("code")?.endsWith(".blocked") == true) "finance.blocked" else "finance.rejected"
        else -> throw CloudError("finance.pending")
    }
    if (error != null) intent.optJSONObject("deferred")?.let {
        outbox.put(intent.getString("operationId"), it.put("reason", "inspect"))
    }
    financeIntent = null
    save()
    if (error != null) throw CloudError(error)
}
