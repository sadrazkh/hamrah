package hamrah.sync

import org.json.JSONObject

internal val obligationCommands = setOf("OpenObligation", "SettleObligation", "ReverseObligation")

data class CloudObligation(val id: String, val title: String, val kind: String, val version: String,
    val state: String, val amount: Long, val outstanding: Long, val history: List<CloudAllocation>) {
    fun reversible(row: CloudAllocation) = state != "cancelled" && row in history && row.reverses == null &&
        history.none { it.reverses == row.entry } &&
        (row.action !in setOf("lend", "borrow") || outstanding == amount)
}

data class CloudAllocation(val entry: String, val account: String, val action: String, val method: String,
    val amount: Long, val fee: Long, val interest: Long, val reverses: String?, val date: String)

internal fun JSONObject.obligations(): List<CloudObligation> {
    val entries = visible("entry")
    val allocations = visible("obligation_allocation").values.groupBy { it.str("obligationId") }
    return visible("obligation").map { (id, value) ->
        val history = allocations[id].orEmpty().sortedByDescending { it.getString("obligationVersion").toLong() }.map {
            val entry = it.getString("entryId")
            CloudAllocation(entry, it.getString("accountId"), it.getString("action"), it.getString("method"),
                it.getString("amount").toLong(), it.getString("fee").toLong(), it.getString("interest").toLong(), it.str("reversesId"),
                entries[entry]?.str("businessDate").orEmpty())
        }
        CloudObligation(id, value.getString("title"), value.getString("kind"), value.getString("_version"),
            value.getString("state"), value.getString("amount").toLong(), value.getString("outstanding").toLong(), history)
    }.sortedBy { it.title }
}

internal fun obligationPayment(row: CloudObligation?, kind: String, title: String, wallet: String,
    amount: Long, method: String = "cash", fee: Long = 0, feeId: String = "",
    interest: Long = 0, interestId: String = ""): JSONObject {
    require(wallet.isNotBlank() && amount > 0 && fee >= 0 && interest >= 0)
    require(fee <= Long.MAX_VALUE - amount && interest <= Long.MAX_VALUE - amount - fee)
    val payload = JSONObject().put("amount", amount.toString()).put("accountId", wallet)
    if (row == null) {
        require(kind in setOf("receivable", "borrowing") && title.trim().length in 1..120 &&
            method == "cash" && fee == 0L && interest == 0L)
        return financeCommand("OpenObligation", payload.put("title", title.trim()).put("kind",kind))
    }
    require(row.state == "open" && amount <= row.outstanding && method in setOf("cash","clearedCheck"))
    require(row.kind == "borrowing" || fee == 0L && interest == 0L)
    require(fee == 0L || feeId.isNotBlank())
    require(interest == 0L || interestId.isNotBlank() && (fee == 0L || feeId != interestId))
    if (fee > 0) payload.put("fee",fee.toString()).put("feeCategoryId",feeId)
    if (interest > 0) payload.put("interest",interest.toString()).put("interestCategoryId",interestId)
    return financeCommand("SettleObligation",payload.put("method",method))
        .put("entityId",row.id).put("baseVersion",row.version)
}

internal fun CloudObligation.reverse(row: CloudAllocation): JSONObject {
    require(reversible(row))
    return financeCommand("ReverseObligation",JSONObject().put("entryId",row.entry))
        .put("entityId",id).put("baseVersion",version)
}

internal fun JSONObject.matchesObligationWarning(cmd: JSONObject, account: String?): Boolean {
    val payload = cmd.getJSONObject("payload")
    if (account == null) return false
    if (cmd.str("type") == "OpenObligation") return payload.str("kind") == "receivable" &&
        payload.str("accountId") == account
    val current = obligations().find { it.id == cmd.str("entityId") && it.version == cmd.str("baseVersion") }
        ?: return false
    return when (cmd.str("type")) {
        "SettleObligation" -> current.kind == "borrowing" && payload.str("accountId") == account
        "ReverseObligation" -> current.history.any { it.entry == payload.str("entryId") &&
            it.account == account && it.action in setOf("borrow","collect") && current.reversible(it) }
        else -> false
    }
}

internal fun JSONObject.matchesObligation(cmd: JSONObject, receipt: JSONObject): Boolean {
    val id = cmd.getString("entityId")
    val version = (cmd.str("baseVersion")?.toLong() ?: 0L) + 1
    val item = visible("obligation")[id] ?: return false
    if (receipt.str("entityVersion") != version.toString() || item.getString("_version").toLong() < version) return false
    val ids = receipt.optJSONArray("resultIds") ?: return false
    val results = (0 until ids.length()).map { ids.getString(it) }.toSet()
    val allocation = visible("obligation_allocation").entries.singleOrNull { (key,row) ->
        key in results && row.str("obligationId") == id && row.str("obligationVersion") == version.toString()
    }?.value ?: return false
    val key = allocation.getString("entryId")
    val entry = visible("entry")[key] ?: return false
    if (id !in results || key !in results || entry.str("operationId") != cmd.str("operationId") ||
        entry.str("kind") != allocation.str("action")) return false
    val p = cmd.getJSONObject("payload")
    if (cmd.str("type") == "ReverseObligation") return allocation.str("action") == "reversal" &&
        allocation.str("reversesId") == p.str("entryId") && entry.str("reversesId") == p.str("entryId")
    val claim = item.str("kind") == "receivable"
    val open = cmd.str("type") == "OpenObligation"
    if (open && (p.str("kind") != item.str("kind") || item.str("principalAccountId") !in results)) return false
    val action = if (open) (if (claim) "lend" else "borrow") else (if (claim) "collect" else "repay")
    return allocation.str("action") == action && allocation.str("amount") == p.str("amount") &&
        allocation.str("accountId") == p.str("accountId") && allocation.str("method") == p.optString("method","cash") &&
        allocation.str("fee") == p.optString("fee","0") && allocation.str("interest") == p.optString("interest","0")
}
