export type TimeBlock = { start: number; end: number }

const isMinute = (value: number) => Number.isInteger(value) && value >= 0 && value <= 1440
const isBlock = ({ start, end }: TimeBlock) => isMinute(start) && isMinute(end) && start < end

// Each minute is relative to the same resolved civil day. Return null if any
// input must be clarified, or [] if the valid window has no room.
export function suggestFreeTime(
  window: TimeBlock,
  duration: number,
  occupied: ReadonlyArray<TimeBlock | null>,
): TimeBlock[] | null {
  if (!isBlock(window) || !isMinute(duration) || duration === 0) return null
  const blocks: TimeBlock[] = []
  for (const block of occupied) {
    if (block === null || !isBlock(block)) return null
    if (block.end > window.start && block.start < window.end) blocks.push(block)
  }
  blocks.sort((a, b) => a.start - b.start)
  const candidates: TimeBlock[] = []
  let cursor = window.start
  for (const { start, end } of blocks) {
    if (cursor + duration <= start) candidates.push({ start: cursor, end: cursor + duration })
    cursor = Math.max(cursor, end)
  }
  if (cursor + duration <= window.end) candidates.push({ start: cursor, end: cursor + duration })
  return candidates
}
