package hamrah.sync

import org.json.JSONObject
import java.time.Instant

/** A receipt from an older generation is evidence only. Never copy its revision into the replica. */
internal fun CloudSession.holdAfterRestore(intent: JSONObject, command: JSONObject, receipt: JSONObject?) {
    val operation = identifier(intent.getString("operationId"))
    val target = identifier(command.getString("entityId"))
    val financial = intent.has("command")
    val matches = receipt != null && receipt.str("operationId") == operation &&
        receipt.str("status") == "accepted" && receipt.str("entityId") == target &&
        receipt.str("epoch") == intent.str("epoch") && (receipt.str("revision")?.toLongOrNull() ?: 0) > 0 &&
        if (financial) replica.provesPayment(command, receipt) else {
            val version = receipt.str("entityVersion")
            // Absence alone cannot establish that a deletion succeeded.
            command.str("type") != "TrashTask" && version != null &&
                version == command.expectedTaskVersion() &&
                (command.str("type") !in projectCommands || replica.projectProof(command, receipt)) &&
                matchesTask(command, target, version)
        }
    val row = intent.optJSONObject("deferred") ?: JSONObject()
        .put("queuedAt", Instant.now().toString()).put("key", target)
        .put("epoch", intent.getString("epoch")).put("title", intent.str("summary").orEmpty())
        // Keep only identifiers for immediate writes. Never copy assistant input into the queue.
        .put("command", JSONObject().put("type", command.optString("type", "SetOccurrenceState"))
            .put("operationId", operation).put("entityId", target).put("payload", JSONObject()))
    outbox.put(operation, row.put("reason", if (matches) "recovered" else "inspect")
        .put("reviewEpoch", epoch))
    if (financial) financeIntent = null else taskIntent = null
    save()
}

private fun JSONObject.provesPayment(command: JSONObject, receipt: JSONObject): Boolean {
    val type = command.str("type")
    val target = command.getString("entityId")
    val payload = command.getJSONObject("payload")
    val payment = when (type) {
        "RecordExpense", "RecordIncome", "Transfer" -> target
        "SettleDue" -> {
            if (!matchesDue(command, receipt)) return false
            visible("due_slot")[target]?.str("paymentId") ?: return false
        }
        else -> return false
    }
    val entry = visible("entry")[payment] ?: return false
    val expectedKind = when (type) {
        "Transfer" -> "transfer"
        "RecordIncome" -> "income"
        else -> "expense"
    }
    if (entry.str("operationId") != command.str("operationId") || entry.str("kind") != expectedKind ||
        (type != "SettleDue" && receipt.str("entityVersion") != entry.str("_version"))) return false
    val lines = visible("posting").values.filter { it.str("entryId") == payment }
    val side = if (type == "RecordIncome") "debit" else "credit"
    val account = payload.str(if (type == "Transfer") "fromAccountId" else "accountId") ?: return false
    val amount = payload.str("amount") ?: return false
    return lines.any { it.str("accountId") == account && it.str("amount") == amount && it.str("side") == side } &&
        lines.any { it.str("side") == (if (side == "credit") "debit" else "credit") && it.str("amount") == amount }
}
