package hamrah.sync

import hamrah.MoveReviewCandidate
import hamrah.MoveReviewLanguage
import hamrah.MoveReviewRange
import hamrah.reviewMovePreview
import hamrah.finance.asciiDigits
import hamrah.planning.TimeBlock
import hamrah.planning.suggestFreeTime
import hamrah.storage.newId
import java.time.*
import org.json.JSONArray
import org.json.JSONObject

internal val calendarCommands = setOf("CreateBlock", "ProposeMoves", "ApplyProposal")

data class Interval(val start: Instant, val end: Instant) {
    fun overlaps(other: Interval) = start < other.end && end > other.start
    fun label(zone: ZoneId) = "${start.atZone(zone).toLocalDateTime()} → ${end.atZone(zone).toLocalDateTime()}"
    fun fields() = JSONObject().put("startAt", start.toString()).put("endAt", end.toString())
}

data class CalendarBlock(val id: String, val title: String, val version: String, val range: Interval,
    val zone: ZoneId, val locked: Boolean, val occurrence: String?)
data class MoveCard(val id: String, val version: String, val block: CalendarBlock, val target: Interval)
data class CalendarReview(val scope: String, val version: String, val blocks: List<CalendarBlock>,
    val cards: List<MoveCard>, val tasks: List<CloudTask>) {
    fun free(range: Interval, except: String? = null) =
        blocks.none { it.id != except && range.overlaps(it.range) }

    fun eligible(block: CalendarBlock, target: Interval): Boolean {
        if (block.locked || target == block.range || !free(target, block.id) ||
            Duration.between(target.start, target.end) != Duration.between(block.range.start, block.range.end)) return false
        if (block.occurrence == null) return true
        val row = tasks.singleOrNull { it.id == block.occurrence && !it.done && it.editable } ?: return false
        return runCatching {
            val date = LocalDate.parse(row.date)
            val zone = ZoneId.of(row.timeZone ?: "Asia/Tehran")
            val deadline = row.time?.let { date.atTime(LocalTime.parse(it)).atZone(zone) }
                ?: date.plusDays(1).atStartOfDay(zone)
            target.end <= deadline.toInstant()
        }.getOrDefault(false)
    }

    fun reviewable(block: CalendarBlock, target: Interval, calendar: String): Boolean {
        val date = block.range.start.atZone(block.zone).toLocalDate()
        val zero = date.atStartOfDay(block.zone).toInstant()
        val next = date.plusDays(1).atStartOfDay(block.zone).toInstant()
        if (next != zero.plusSeconds(86400) || listOf(block.range.start, block.range.end, target.start, target.end)
                .any { it < zero || it >= next || it.nano != 0 || it.epochSecond % 60 != 0L }) return false
        fun clock(value: Instant) = value.atZone(block.zone).toLocalTime().toString()
        fun range(value: Interval) = MoveReviewRange(clock(value.start), clock(value.end))
        val move = MoveReviewCandidate(block.id, range(block.range), range(target), null, !eligible(block, target))
        return reviewMovePreview(listOf(move), block.id, calendar, version, MoveReviewLanguage.EN).canConfirm
    }

    fun suggestions(block: CalendarBlock, from: String, until: String): List<Interval> {
        val date = block.range.start.atZone(block.zone).toLocalDate()
        val zero = date.atStartOfDay(block.zone).toInstant()
        val next = date.plusDays(1).atStartOfDay(block.zone).toInstant()
        if (next != zero.plusSeconds(86400) || block.range.end >= next ||
            listOf(block.range.start, block.range.end).any { it.nano != 0 || it.epochSecond % 60 != 0L }) return emptyList()
        val window = minutes(from, until) ?: return emptyList()
        val busy = blocks.filter { it.range.start < next && it.range.end > zero }.map {
            val start = Duration.between(zero, maxOf(zero, it.range.start)).toMinutes().toInt()
            val end = Duration.between(zero, minOf(next, it.range.end).minusNanos(1)).toMinutes().toInt() + 1
            TimeBlock(start, end)
        }
        val duration = Duration.between(block.range.start, block.range.end).toMinutes().toInt()
        return suggestFreeTime(window, duration, busy).orEmpty().map {
            Interval(zero.plusSeconds(it.start * 60L), zero.plusSeconds(it.end * 60L))
        }.filter { eligible(block, it) }
    }
}

private fun minutes(from: String, until: String): TimeBlock? {
    fun minute(text: String): Int? {
        val value = asciiDigits(text)
        if (!Regex("([01][0-9]|2[0-3]):[0-5][0-9]").matches(value)) return null
        return LocalTime.parse(value).toSecondOfDay() / 60
    }
    return TimeBlock(minute(from) ?: return null, minute(until) ?: return null).takeIf { it.start < it.end }
}

internal fun tehranRange(day: String, from: String, until: String): Interval? {
    val window = minutes(from, until) ?: return null
    if (!validFinanceDay(asciiDigits(day))) return null
    val date = LocalDate.parse(asciiDigits(day))
    val zone = ZoneId.of("Asia/Tehran")
    val zero = date.atStartOfDay(zone).toInstant()
    if (date.plusDays(1).atStartOfDay(zone).toInstant() != zero.plusSeconds(86400)) return null
    return Interval(zero.plusSeconds(window.start * 60L), zero.plusSeconds(window.end * 60L))
}

internal fun CloudSession.calendar(): CalendarReview? {
    if (replica.optInt("projection") != REPLICA_PROJECTION) return null
    val blocks = replica.visible("block").filterValues { it.str("status") == "active" }.map { (id, b) ->
        CalendarBlock(id, b.getString("title"), b.getString("_version"),
            Interval(Instant.parse(b.getString("startAt")), Instant.parse(b.getString("endAt"))),
            ZoneId.of(b.getString("timeZone")), b.getBoolean("locked"), b.str("occurrenceId"))
    }
    val version = replica.visible("calendar_state").values.singleOrNull()?.getString("scheduleVersion") ?: "0"
    val review = CalendarReview(taskScope, version, blocks, emptyList(), tasks())
    val moves = replica.visible("proposed_move").values.groupBy { it.str("proposalId") }
    val cards = replica.visible("proposal").mapNotNull { (id, p) ->
        if (p.str("confirmedAt") != null || p.str("calendarVersion") != version) return@mapNotNull null
        val move = moves[id]?.singleOrNull() ?: return@mapNotNull null
        val block = blocks.singleOrNull { it.id == move.str("blockId") && it.version == move.str("expectedVersion") }
            ?: return@mapNotNull null
        val target = Interval(Instant.parse(move.getString("proposedStart")), Instant.parse(move.getString("proposedEnd")))
        if (review.reviewable(block, target, p.getString("calendarVersion"))) MoveCard(id, p.getString("_version"), block, target) else null
    }
    return review.copy(cards = cards)
}

private suspend fun CloudClient.calendarWrite(review: CalendarReview, type: String, payload: JSONObject,
    id: String = newId(), base: String? = null) = run {
    checkTaskWrite()
    if (outbox.length() != 0 || taskScope != review.scope) throw CloudError("task.conflict")
    requirePlanCommand(type)
    refreshReplica()
    if (calendar() != review) throw CloudError("task.conflict")
    pushTask(JSONObject().put("type", type).put("entityId", id).put("operationId", newId())
        .put("baseVersion", base ?: JSONObject.NULL).put("payload", payload))
    state()
}

internal suspend fun CloudClient.addBlock(review: CalendarReview, title: String, range: Interval): CloudState {
    require(title.trim().length in 1..240 && review.free(range) && range.end > range.start)
    return calendarWrite(review, "CreateBlock", range.fields().put("title", title.trim()).put("timeZone", "Asia/Tehran"))
}

internal suspend fun CloudClient.proposeBlock(review: CalendarReview, block: CalendarBlock, target: Interval): CloudState {
    require(block in review.blocks && review.reviewable(block, target, review.version))
    val move = target.fields().put("blockId", block.id).put("version", block.version)
    return calendarWrite(review, "ProposeMoves", JSONObject().put("calendarVersion", review.version)
        .put("moves", JSONArray().put(move)))
}

internal suspend fun CloudClient.applyCard(review: CalendarReview, card: MoveCard): CloudState {
    require(card in review.cards)
    val target = JSONObject().put("kind", "block").put("id", card.block.id).put("version", card.block.version)
    return calendarWrite(review, "ApplyProposal", JSONObject().put("calendarVersion", review.version)
        .put("targets", JSONArray().put(target)), card.id, card.version)
}

internal fun JSONObject.calendarProof(intent: JSONObject, id: String, version: String): Boolean {
    val payload = intent.getJSONObject("payload")
    fun same(a: String?, b: String?) = a != null && b != null && Instant.parse(a) == Instant.parse(b)
    if (intent.str("type") == "CreateBlock") {
        val b = visible("block")[id] ?: return false
        return b.str("_version") == version && b.str("title") == payload.str("title") &&
            same(b.str("startAt"), payload.str("startAt")) && same(b.str("endAt"), payload.str("endAt"))
    }
    val proposal = visible("proposal")[id] ?: return false
    val move = visible("proposed_move").values.singleOrNull { it.str("proposalId") == id } ?: return false
    if (proposal.str("_version") != version || proposal.str("calendarVersion") != payload.str("calendarVersion")) return false
    if (intent.str("type") == "ProposeMoves") {
        val row = payload.getJSONArray("moves").getJSONObject(0)
        return proposal.isNull("confirmedAt") && row.str("blockId") == move.str("blockId") &&
            row.str("version") == move.str("expectedVersion") && same(row.str("startAt"), move.str("proposedStart")) &&
            same(row.str("endAt"), move.str("proposedEnd"))
    }
    val target = payload.getJSONArray("targets").getJSONObject(0)
    val block = visible("block")[target.getString("id")] ?: return false
    return !proposal.isNull("confirmedAt") && move.str("blockId") == target.str("id") &&
        target.str("version") == move.str("expectedVersion") && block.getLong("_version") > target.getLong("version") &&
        visible("calendar_state").values.singleOrNull()?.getLong("scheduleVersion")?.let { it > payload.getLong("calendarVersion") } == true &&
        (block.getLong("_version") > target.getLong("version") + 1 ||
        same(block.str("startAt"), move.str("proposedStart")) && same(block.str("endAt"), move.str("proposedEnd")))
}
