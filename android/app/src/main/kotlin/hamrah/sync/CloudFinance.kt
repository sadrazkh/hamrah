package hamrah.sync

import hamrah.R
import hamrah.storage.newId
import java.math.BigInteger
import java.time.Instant
import java.time.ZoneId
import org.json.JSONArray
import org.json.JSONObject

data class FinanceAccount(val id: String, val name: String, val kind: String,
                          val net: BigInteger = BigInteger.ZERO, val known: Boolean = false)
data class FinanceEntry(val id: String, val root: String, val version: String, val kind: String, val date: String,
                        val title: String, val amount: BigInteger, val accounts: String)
data class FinanceReview(val id: String, val code: String, val wallet: String, val summary: String)
data class CloudFinanceState(
    val accounts: List<FinanceAccount> = emptyList(),
    val categories: List<FinanceAccount> = emptyList(),
    val entries: List<FinanceEntry> = emptyList(),
    val pending: Boolean = false, val review: FinanceReview? = null,
    val epoch: String = ""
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
    val policies = visible("balance_policy").values.associateBy { it.getString("accountId") }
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
        if (kind !in setOf("cash", "bank")) null else FinanceAccount(id, value.getString("name"), kind,
            totals[id] ?: BigInteger.ZERO, policies[id]?.str("openingState") in setOf("zero", "posted"))
    }.sortedBy { it.name }
    val categories = visible("category").mapNotNull { (id, value) ->
        val type = accounts[value.str("accountId")]?.str("accountClass") ?: return@mapNotNull null
        FinanceAccount(id, value.getString("title"), type)
    }.sortedBy { it.name }
    val entries = visible("entry")
    val reversed = entries.values.mapNotNullTo(hashSetOf()) { it.str("reversesId") }
    val postings = lines.groupBy { it.getString("entryId") }
    val history = entries.mapNotNull { (id, entry) ->
        if (id in reversed || entry.str("reversesId") != null) return@mapNotNull null
        val legs = postings[id]?.sortedBy { it.getInt("lineNo") } ?: return@mapNotNull null
        FinanceEntry(id, entry.str("rootEntryId") ?: id, entry.str("chainVersion") ?: "1",
            entry.getString("kind"), entry.getString("businessDate"), entry.str("description").orEmpty(),
            legs.first().getString("amount").toBigInteger(),
            legs.take(2).asReversed().mapNotNull { accounts[it.str("accountId")]?.str("name") }.joinToString(" → "))
    }.sortedWith(compareByDescending<FinanceEntry> { it.date }.thenByDescending { it.id })
    return CloudFinanceState(wallets, categories, history, epoch = str("epoch").orEmpty())
}

internal fun financeAmount(input: String, toman: Boolean, zero: Boolean): String? {
    val digits = input.trim()
    if (digits.isEmpty() || digits.length > 19 || !digits.all { it.isDigit() }) return null
    val irr = digits.map { it.digitToInt() }.joinToString("").toBigInteger() *
        if (toman) BigInteger.TEN else BigInteger.ONE
    return irr.takeIf { (zero || it.signum() > 0) && it.bitLength() <= 63 }?.toString()
}

internal fun financeCommand(type: String, payload: JSONObject, entry: FinanceEntry? = null,
                            now: Instant = Instant.now()): JSONObject {
    if (entry != null) payload.put("effectiveEntryId", entry.id)
    if (type != "CancelEntry") payload.put("currency", "IRR")
    if (type == "CreateAccount" && payload.has("openingAmount"))
        payload.put("openingDate", now.atZone(ZoneId.of("Asia/Tehran")).toLocalDate().toString())
    if (type in setOf("Transfer", "RecordExpense", "RecordIncome"))
        payload.put("occurredAt", now.toString()).put("timeZone", "Asia/Tehran")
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

internal suspend fun CloudClient.postFinance(session: CloudState, command: JSONObject, summary: String) = run {
    financeScope(session)
    if (financeIntent != null || command.has("warnings")) throw CloudError("finance.pending")
    sendFinance(command, summary)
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
        sendFinance(command, intent.getString("summary"))
    }
    state()
}

private fun CloudSession.sendFinance(command: JSONObject, summary: String) {
    val commands = api("capabilities").getJSONArray("supportedCommands")
    if ((0 until commands.length()).none { commands.getString(it) == command.getString("type") })
        throw CloudError("unsupported")
    financeIntent = JSONObject().put("operationId", command.getString("operationId"))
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
    val error = when {
        intent.str("epoch") != epoch || receipt == null -> "finance.conflict"
        receipt.str("status") == "accepted" -> {
            val entity = command.getString("entityId")
            val kind = if (command.str("type") == "CreateAccount") "ledger_account" else "entry"
            if (receipt.str("entityId") != entity || receipt.str("epoch") != epoch ||
                (receipt.str("revision")?.toLongOrNull() ?: 0L) !in 1L..revision ||
                replica.optJSONObject(kind)?.has(entity) != true) throw CloudError("finance.pending")
            null
        }
        receipt.str("status") == "needsConfirmation" -> {
            val warning = receipt.getJSONObject("warning")
            val account = warning.str("accountId")
            if (warning.str("code") in setOf("balance.negative", "balance.unknown") &&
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
    financeIntent = null
    save()
    if (error != null) throw CloudError(error)
}
