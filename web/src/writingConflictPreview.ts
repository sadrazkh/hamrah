type Head = { title: string; body: string; day: string | null; tags: readonly string[]; hidden: boolean }
type ChecklistItem = { id: string; version: string; text: string; done: boolean }
type Selection = { version: string; selected: number }
type Unavailable = { state: 'closed' | 'locked' | 'expired' }
type Rejected = Unavailable | { state: 'stale' } | { state: 'selection-required' } | { state: 'cancelled' }

export type ConflictInput = {
  language: 'en' | 'fa'
  access: 'open' | 'closed' | 'locked'
  now: number
  expiresAt: number | null
  version: string
  heads: readonly Head[]
  items: readonly ChecklistItem[]
}

const labels = {
  en: { choose: 'Choose a version', cancel: 'Cancel review', checklist: 'Checklist' },
  fa: { choose: 'یک نسخه را انتخاب کنید', cancel: 'لغو بررسی', checklist: 'چک‌لیست' },
} as const

function unavailable(input: ConflictInput): Unavailable | undefined {
  if (input.access !== 'open') return { state: input.access }
  if (!Number.isFinite(input.now) ||
      (input.expiresAt !== null && (!Number.isFinite(input.expiresAt) || input.now >= input.expiresAt))) {
    return { state: 'expired' }
  }
}

export function reviewWritingMerge(input: ConflictInput, choice: Selection | null): Rejected | {
  state: 'reviewed'; version: string; selected: number
} {
  const block = unavailable(input)
  if (block) return block
  if (choice === null) return { state: 'cancelled' }
  if (choice.version !== input.version) return { state: 'stale' }
  if (!Number.isInteger(choice.selected) || choice.selected < 0 ||
      choice.selected >= input.heads.length || input.heads.length < 2) {
    return { state: 'selection-required' }
  }
  return { state: 'reviewed', version: input.version, selected: choice.selected }
}

/** The caller provides validated heads only inside the private editor. Selection is local UI state. */
export function previewWritingConflict(input: ConflictInput, choice?: Selection | null): Rejected | {
  state: 'review'
  dir: 'ltr' | 'rtl'
  labels: (typeof labels)[keyof typeof labels]
  version: string
  selected: number | null
  heads: ReadonlyArray<{ index: number; content: Head }>
} {
  const block = unavailable(input)
  if (block) return block
  if (input.heads.length < 2) return { state: 'selection-required' }
  let selected = null
  if (choice !== undefined) {
    const review = reviewWritingMerge(input, choice)
    if (review.state !== 'reviewed') return review
    selected = review.selected
  }
  return {
    state: 'review',
    dir: input.language === 'fa' ? 'rtl' : 'ltr',
    labels: labels[input.language],
    version: input.version,
    selected,
    heads: input.heads.map((content, index) => ({ index, content })),
  }
}

export function previewChecklistToggle(input: ConflictInput, id: string, version: string): Unavailable | {
  state: 'stale'
} | { state: 'preview'; items: readonly ChecklistItem[] } {
  const block = unavailable(input)
  if (block) return block
  const selected = input.items.find(item => item.id === id)
  if (!selected || selected.version !== version) return { state: 'stale' }
  return {
    state: 'preview',
    items: input.items.map(item => item === selected ? { ...item, done: !item.done } : item),
  }
}
