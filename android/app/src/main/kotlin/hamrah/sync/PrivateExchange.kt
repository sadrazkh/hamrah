package hamrah.sync

import hamrah.WritingPageReview
import hamrah.storage.PrivateWriting
import hamrah.storage.readWriting
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.util.UUID

// Keep private text out of diagnostic strings, ordinary sync rows and background queues.
class PrivateView internal constructor(
    internal val records: List<JSONObject>,
    internal val pending: List<JSONObject>,
    internal val until: Long,
    internal val review: JSONObject?,
)

private val CloudSession.privateDrafts get() = root.child("writingDrafts").child(taskScope)
private val CloudSession.view get() = root.getJSONObject("session").child("privateView").child(epoch)

internal fun CloudSession.privateView(): PrivateView? {
    if (!replica.has("epoch")) return null
    val current = root.getJSONObject("session").optJSONObject("privateView")?.optJSONObject(epoch) ?: return null
    val end = current.optLong("until")
    if (System.currentTimeMillis() >= end) return null
    return PrivateView(current.getJSONArray("rows").objects(),privateDrafts.keys().asSequence().map {
        privateDrafts.getJSONObject(it)
    }.toList(),end,current.optJSONObject("review"))
}

private fun CloudSession.capabilities(): JSONObject {
    val caps = api("capabilities")
    require(WritingPageReview.stage(caps,epoch,emptyList()) == WritingPageReview.Result.Incomplete)
    return caps
}

private fun CloudSession.readPrivate() {
    val caps = capabilities()
    val pages = mutableListOf<WritingPageReview.Reply>()
    var after: String? = null
    var revision: String? = null
    while (true) {
        val cursor = if (after == null) "" else "&after=$after&revision=$revision"
        val page = api("sync/writing?workspaceId=$workspace&epoch=$epoch&writingVersion=1$cursor")
        pages.add(WritingPageReview.Reply(200,after,revision,page))
        when (val result = WritingPageReview.stage(caps,epoch,pages)) {
            is WritingPageReview.Result.Complete -> {
                val end = Instant.parse(root.getJSONObject("session").getString("expiresAt")).toEpochMilli()
                view.put("rows",JSONArray(result.records)).put("until",minOf(end,System.currentTimeMillis()+1800000L))
                save()
                return
            }
            WritingPageReview.Result.Incomplete -> {
                after = page.getString("nextAfter")
                revision = page.getString("revision")
            }
            else -> throw CloudError("guest.review_required")
        }
    }
}

internal fun writingDraft(row: JSONObject, index: Int, body: String): JSONObject {
    require(row.str("state") == "active" && body.length <= 4000)
    val heads = row.getJSONArray("heads")
    val content = JSONObject(heads.getJSONObject(index).toString()).put("body",body)
    return JSONObject().put("operationId", UUID.randomUUID().toString()).put("entityId",row.getString("id"))
        .put("baseVersion",row.getString("version")).put("type",if (heads.length()>1) "writing.resolve" else "writing.edit")
        .put("payload",JSONObject().put("content",content))
}

internal fun CloudSession.sendPrivate(id: String) {
    val draft = privateDrafts.getJSONObject(id)
    capabilities()
    val result = api("sync/push", JSONObject().put("schemaVersion",1).put("writingVersion",1)
        .put("workspaceId",workspace).put("epoch",epoch).put("commands",JSONArray().put(draft)))
        .getJSONArray("results").objects().single()
    require(result.str("operationId")==id && result.str("entityId")==draft.str("entityId") &&
        result.str("status")=="accepted" && result.str("epoch")==epoch)
    readPrivate()
    privateDrafts.remove(id)
    save()
}

internal fun privateCreate(row: PrivateWriting, ids: List<String>): Map<String,Any?> {
    require(row.trashedAt==null && ids.size==row.checklist.size)
    val content = mapOf("title" to row.title,"body" to row.body,"hidden" to row.hidden,
        "tags" to row.tags,"day" to row.day)
    val items = row.checklist.mapIndexed { i,item ->
        mapOf("itemId" to ids[i],"text" to item.text,"done" to item.done)
    }
    return mapOf("type" to "writing.create","baseVersion" to null,"payload" to mapOf("content" to content,"items" to items))
}

private suspend fun CloudSession.transferPrivate(id: String, confirm: Boolean) {
    require(queue==null)
    val row = db.readWriting().single { it.id==id && it.trashedAt==null }
    val space = requireNotNull(db.guest().workspace()).id
    val kinds = capabilities().getJSONObject("guestImport").getJSONArray("kinds")
    require((0 until kinds.length()).map { kinds.getString(it) }.containsAll(listOf("journal","note")))
    val review = if (confirm) view.getJSONObject("review") else JSONObject()
    val ids = if (confirm) review.getJSONArray("ids").let { a -> List(a.length()){a.getString(it)} }
        else row.checklist.map { UUID.randomUUID().toString() }
    val command = privateCreate(row,ids)
    val item = mapOf("sourceId" to id,"kind" to if (row.day==null) "note" else "journal",
        "version" to "1","digest" to digest(command))
    val source = mapOf("sourceSpaceId" to space,"includePrivate" to true,"items" to listOf(item))
    val sourceDigest = digest(source)
    if (!confirm) {
        val input = source + mapOf("writingVersion" to 1,"workspaceId" to workspace,
            "epoch" to epoch,"sourceDigest" to sourceDigest)
        val plan = api("guest/preview",JSONObject(canonical(input)))
        val target = plan.getJSONArray("items").mappings().single()
        require(target == GuestMapping(id,id,"new","0"))
        view.put("review",review.put("plan",plan).put("snapshot",row.json()).put("ids",JSONArray(ids))
            .put("sourceDigest",sourceDigest).put("operationId",UUID.randomUUID().toString()))
        save()
        return
    }
    require(review.getString("sourceDigest")==sourceDigest)
    val plan = review.getJSONObject("plan")
    val importId = identifier(plan.getString("importId"))
    val common = JSONObject().put("importId",importId).put("reviewDigest",plan.getString("reviewDigest"))
    var status = api("guest/$importId")
    require(status.str("importId")==importId)
    if (status.str("state")!="completed") {
        require(Instant.parse(plan.getString("expiresAt"))>Instant.now())
        if (status.str("state")=="preview") {
            val decision = JSONObject().put("sourceId",id).put("targetId",id).put("action","create")
            status = api("guest/approve",JSONObject(common.toString()).put("sourceDigest",sourceDigest)
                .put("mode",if (plan.str("revision")=="0") "transfer" else "merge")
                .put("decisions",JSONArray().put(decision)))
        }
        require(status.str("importId")==importId && status.str("state")=="approved" && status.str("nextPart")=="0")
        val cmd = JSONObject(canonical(command)).put("entityId",id).put("operationId",review.getString("operationId"))
        val itemUpload = JSONObject().put("sourceId",id).put("command",cmd)
        status = api("guest/chunks",common.put("part","0").put("final",true).put("items",JSONArray().put(itemUpload)))
        require(status.str("state")=="completed" && status.str("importId")==importId)
    }
    view.remove("review")
    save()
    readPrivate()
}

internal sealed interface PrivateAction {
    data object Read : PrivateAction
    class Save(val draft: JSONObject) : PrivateAction
    class Send(val id: String) : PrivateAction
    class Discard(val id: String) : PrivateAction
    class Copy(val id: String,val confirm: Boolean) : PrivateAction
    data object Cancel : PrivateAction
}

internal suspend fun CloudClient.privateAction(expected: CloudState, action: PrivateAction) = run {
    require(state().ownerId==expected.ownerId && signedIn && origin==expected.origin &&
        workspace==expected.workspaceId && epoch==expected.finance.epoch)
    if (action !is PrivateAction.Read) require(privateView()!=null)
    when (action) {
        PrivateAction.Read -> readPrivate()
        is PrivateAction.Save -> {
            val key = action.draft.getString("operationId")
            require(!privateDrafts.has(key))
            privateDrafts.put(key,action.draft)
            save()
        }
        is PrivateAction.Send -> sendPrivate(action.id)
        is PrivateAction.Discard -> { privateDrafts.remove(action.id); save() }
        is PrivateAction.Copy -> transferPrivate(action.id,action.confirm)
        PrivateAction.Cancel -> { view.remove("review"); save() }
    }
    state()
}
