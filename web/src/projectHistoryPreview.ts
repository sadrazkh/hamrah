type Project = { id: string; title: string; status: 'open' | 'archived'; version: string }
type Task = { id: string; projectId: string; title: string; status: 'open' | 'completed' }
type Goal = { id: string; projectId: string; title: string; source: 'manual' | 'finance'; milestoneDay: string | null }
type Pending = { taskId: string; targetProjectId: string; reviewedVersion: string }
type LinkReason = 'missing' | 'stale' | 'archived'

export type ProjectHistoryInput = {
  language: 'en' | 'fa'
  visible: boolean
  historyProjectId: string | null
  projects: readonly Project[]
  tasks: readonly Task[]
  goals: readonly Goal[]
  pending: Pending | null
}

const translations = {
  en: { open: 'Open', archived: 'Archived', completed: 'Completed' },
  fa: { open: 'باز', archived: 'بایگانی‌شده', completed: 'انجام‌شده' },
} as const

function reviewLink(pending: Pending | null, projects: readonly Project[]) {
  if (!pending) return null
  const project = projects.find(candidate => candidate.id === pending.targetProjectId)
  const reasons: LinkReason[] = []
  if (!project) {
    reasons.push('missing')
  } else {
    if (pending.reviewedVersion !== project.version) reasons.push('stale')
    if (project.status === 'archived') reasons.push('archived')
  }
  return { ...pending, state: reasons.length ? 'review' as const : 'current' as const, reasons }
}

/** Project history presentation over already scoped data. Pending links remain separate from task membership. */
export function projectHistoryPreview(input: ProjectHistoryInput) {
  const pendingTaskId = input.pending?.taskId ?? null
  if (!input.visible) return { state: 'hidden' as const, pendingTaskId }
  if (input.projects.length === 0) return { state: 'empty' as const, pendingTaskId }

  const labels = translations[input.language]
  const projects = input.projects.map(project => ({ ...project, statusLabel: labels[project.status] }))
  const selected = projects.find(project => project.id === input.historyProjectId)
  const history = selected ? {
    project: selected,
    tasks: input.tasks.filter(task => task.projectId === selected.id)
      .map(task => ({ ...task, statusLabel: labels[task.status] })),
    goals: input.goals.filter(goal => goal.projectId === selected.id)
      .map(goal => ({ ...goal, manualInput: goal.source === 'manual' })),
  } : null
  return {
    state: 'ready' as const,
    dir: input.language === 'fa' ? 'rtl' as const : 'ltr' as const,
    projects,
    history,
    pending: reviewLink(input.pending, input.projects),
  }
}
