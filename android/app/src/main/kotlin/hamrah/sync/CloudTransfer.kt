package hamrah.sync

import org.json.JSONObject
import java.time.Instant

private fun JSONObject.plan() = GuestPlan(
    identifier(getString("importId")), getString("reviewDigest"), Instant.parse(getString("expiresAt")),
    getString("revision"), getJSONArray("items").mappings()
)

private fun JSONObject.status(plan: GuestPlan): GuestStatus {
    val status = GuestStatus(getString("importId"), getString("state"), getString("nextPart"),
        getJSONArray("mappings").mappings())
    require(status.importId == plan.importId && status.mappings == plan.items)
    return status
}

internal suspend fun CloudSession.prepare(money: Boolean, tasks: Boolean, plans: Boolean = false) {
    if (taskIntent != null) throw CloudError("task.pending")
    if (financeIntent != null) throw CloudError("finance.pending")
    if (outbox.length() != 0) throw CloudError("edit.busy")
    require(queue == null)
    if (!money && !tasks && !plans) throw CloudError("empty")
    refreshReplica()
    val caps = api("capabilities")
    val supported = caps.getJSONArray("supportedSchemas")
    val limits = caps.optJSONObject("guestImport") ?: throw CloudError("unsupported")
    if ((0 until supported.length()).none { supported.getInt(it) == 1 } ||
        limits.optInt("maxPartItems") < 25) throw CloudError("unsupported")

    if (plans) {
        val kinds = limits.optJSONArray("kinds") ?: throw CloudError("unsupported")
        if ((0 until kinds.length()).none { kinds.getString(it) == "due_plan" }) throw CloudError("unsupported")
    }
    val q = JSONObject().put("plans", plans).put("tasks", tasks).put("money", money).put("epoch", epoch)
    val selection = db.selection(owner, workspace, epoch, revision, aliases, q, initial = true)
    if (selection.rows.size > limits.optInt("maxItems")) throw CloudError("too_many")
    val preview = selection.manifest.previewJson
    val response = api("guest/preview", JSONObject(preview))
    val plan = response.plan()
    require(plan.revision == revision.toString())
    queue = q.put("plan", response).put("preview", preview)
        .put("labels", selection.labels(plan)).put("excluded", selection.excluded)
    save()
}

private suspend fun CloudSession.current(q: JSONObject): GuestManifest {
    require(q.getString("epoch") == epoch)
    val selection = db.selection(owner, workspace, epoch, revision, aliases, q, initial = false)
    require(q.getString("preview") == selection.manifest.previewJson)
    return selection.manifest
}

internal suspend fun CloudSession.submit(
    actions: Map<String, String>? = null, mode: String? = null, confirmed: Boolean = false
): CloudState {
    val q = requireNotNull(queue)
    val plan = q.getJSONObject("plan").plan()
    val importPath = "guest/" + plan.importId
    require(q.getString("epoch") == epoch)
    var status = api(importPath).status(plan)
    if (status.state == "completed") return reconcile(q)
    require(status.state in setOf("preview", "approved", "staged"))

    val previous = q.optJSONObject("approval")
    val choices = previous?.getJSONArray("decisions")?.objects()
        ?.associate { it.getString("sourceId") to it.getString("action") } ?: requireNotNull(actions)
    val selectedMode = previous?.getString("mode") ?: requireNotNull(mode)
    require(previous == null || actions == null)
    val source = current(q)
    val uploader = source.approve(source, plan, selectedMode, choices, Instant.now())
    val approval = JSONObject(uploader.approvalJson)
    if (previous == null) {
        require(status.state == "preview")
        q.put("approval", approval)
        save()
    }

    // Only the explicit warning button can promote a challenge to a replayable confirmation.
    if (confirmed) {
        val challenge = requireNotNull(q.optJSONObject("challenge"))
        q.put("balanceReview", challenge.getString("token"))
        q.remove("challenge")
        save()
    } else if (q.has("challenge")) return state()

    if (status.state == "preview") status = api("guest/approve", approval).status(plan)
    var count = 0
    while (status.state != "completed") {
        require(count++ < 25)
        val part = JSONObject(requireNotNull(uploader.nextChunk(current(q), status, Instant.now())))
        if (part.getBoolean("final")) q.str("balanceReview")?.let { part.put("balanceReview", it) }
        status = try {
            api("guest/chunks", part).status(plan)
        } catch (e: CloudError) {
            if (e.code != "guest.balance_review" || !part.getBoolean("final")) throw e
            val problem = requireNotNull(e.details)
            val warning = problem.getJSONObject("warning")
            val expense = identifier(problem.getString("sourceId"))
            val account = identifier(warning.getString("accountId"))
            val code = warning.getString("code")
            require(code == "balance.unknown" || code == "balance.negative")
            require(choices[expense] == "create" && q.reviewItems().any {
                it.kind == "entry" && it.id == expense && account in it.references
            })
            q.put("challenge", JSONObject().put("sourceId", expense).put("accountId", account)
                .put("code", code).put("token", problem.getString("reviewToken")))
            save()
            return state()
        }
        require(status.nextPart.toInt() == part.getInt("part") + 1)
    }
    return reconcile(q)
}

// A completed import may have committed before the app was closed. Never regenerate its commands.
private fun CloudSession.reconcile(q: JSONObject): CloudState {
    refreshReplica()
    require(epoch == q.getString("epoch"))
    val operations = q.getJSONObject("operations")
    val plans = q.reviewItems().filter { it.kind == "due_plan" }.associateBy { it.id }
    for (decision in q.getJSONObject("approval").getJSONArray("decisions").objects()) {
        if (decision.getString("action") != "create") continue
        val operation = identifier(operations.getString(decision.getString("sourceId")))
        val receipt = api("sync/receipts/$operation?workspaceId=$workspace")
        require(receipt.getString("operationId") == operation && receipt.getString("epoch") == epoch &&
            receipt.getString("entityId") == decision.getString("targetId") &&
            receipt.getString("status") == "accepted" && receipt.getString("revision").toLong() <= revision)
        plans[decision.getString("sourceId")]?.let { plan ->
            require(replica.matchesImportedPlan(plan, receipt))
        }
    }
    queue = null
    save()
    return state(completed = true)
}

internal fun CloudSession.cancelQueue(): CloudState {
    val q = requireNotNull(queue)
    val plan = q.getJSONObject("plan").plan()
    val status = try {
        api("guest/" + plan.importId).status(plan)
    } catch (e: CloudError) {
        if (e.code != "guest.missing") throw e
        null
    }
    when (status?.state) {
        "completed" -> throw CloudError("guest.already_completed")
        null, "cancelled", "expired" -> Unit
        else -> {
            val result = api("guest/cancel", JSONObject().put("importId", plan.importId)).status(plan)
            require(result.state == "cancelled" || result.state == "expired")
        }
    }
    queue = null
    save()
    return state()
}

internal fun JSONObject.matchesImportedPlan(plan: ReviewItem, receipt: JSONObject): Boolean {
    val ids = receipt.optJSONArray("resultIds") ?: return false
    val dues = visible("due_slot")
    return plan.slots.isNotEmpty() && ids.length() == plan.slots.size && receipt.str("entityVersion") == "1" &&
        plan.slots.withIndex().all { (i, parts) ->
            val slot = dues[parts[0]] ?: return false
            ids.optString(i) == parts[0] && slot.str("planId") == plan.id && slot.optInt("number") == i + 1 &&
                slot.optInt("total") == ids.length() &&
                (parts[2] == "open" || slot.str("state") == parts[2] && slot.str("paymentId") == parts.getOrNull(3))
        }
}
