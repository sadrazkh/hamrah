package hamrah.planning

data class TimeBlock(val start: Int, val end: Int)

private val civilMinutes = 0..1440
private fun TimeBlock.isValid() = start in civilMinutes && end in civilMinutes && start < end

// Each minute is relative to the same resolved civil day. Return null if any
// input must be clarified, or an empty list if the valid window has no room.
fun suggestFreeTime(window: TimeBlock, duration: Int, occupied: List<TimeBlock?>): List<TimeBlock>? {
    if (!window.isValid() || duration !in 1..civilMinutes.last) return null
    val blocks = mutableListOf<TimeBlock>()
    for (block in occupied) {
        if (block == null || !block.isValid()) return null
        if (block.end > window.start && block.start < window.end) blocks.add(block)
    }
    val candidates = mutableListOf<TimeBlock>()
    var cursor = window.start
    for ((start, end) in blocks.sortedBy(TimeBlock::start)) {
        if (cursor + duration <= start) candidates.add(TimeBlock(cursor, cursor + duration))
        cursor = maxOf(cursor, end)
    }
    if (cursor + duration <= window.end) candidates.add(TimeBlock(cursor, cursor + duration))
    return candidates
}
