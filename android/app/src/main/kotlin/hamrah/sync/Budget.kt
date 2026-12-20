package hamrah.sync

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.math.BigInteger

internal data class BudgetProgress(val spent: BigInteger, val limit: BigInteger) {
    init { require(limit.signum() > 0) }
    val percent: BigInteger = spent.max(BigInteger.ZERO) * BigInteger.valueOf(100) / limit
    val near = percent >= BigInteger.valueOf(80)
    val exhausted = spent >= limit
}

internal fun CloudFinanceState.budgets(start: String, end: String, limits: Map<String, Long>): Map<String, BudgetProgress> {
    val totals = mutableMapOf<String, BigInteger>()
    for (line in lines) {
        if (line.kind != "expense" || line.day !in start..end) continue
        totals[line.account] = (totals[line.account] ?: BigInteger.ZERO) + line.delta
    }
    return categories.mapNotNull { category ->
        if (category.kind != "expense") return@mapNotNull null
        val limit = limits[category.id] ?: return@mapNotNull null
        category.id to BudgetProgress(totals[category.postingAccount] ?: BigInteger.ZERO, BigInteger.valueOf(limit))
    }.toMap()
}

private val budgetLock = Mutex()

internal class BudgetStore(private val storage: CloudStorage, session: CloudState) {
    private val scope = JSONArray(listOf(session.origin, session.ownerId, session.workspaceId)).toString()
    init {
        require(session.origin.isNotBlank() && !session.ownerId.isNullOrBlank() && !session.workspaceId.isNullOrBlank())
    }

    private suspend fun access(change: ((JSONObject) -> Unit)?): Map<String, Long> = withContext(Dispatchers.IO) {
        budgetLock.withLock {
            val root = storage.read()?.let(::JSONObject) ?: JSONObject()
            val caps = if (root.has(scope)) root.getJSONObject(scope) else JSONObject()
            change?.invoke(caps)
            val values = caps.keys().asSequence().associateWith {
                caps.getString(it).toLong().also { n -> require(n > 0) }
            }
            if (change != null) {
                if (values.isEmpty()) root.remove(scope) else root.put(scope, caps)
                storage.write(root.toString())
            }
            values
        }
    }

    suspend fun load() = access(null)

    suspend fun update(category: String, limit: Long?) = access { caps ->
        require(category.isNotBlank() && (limit == null || limit > 0))
        if (limit == null) caps.remove(category) else caps.put(category, limit.toString())
    }
}
