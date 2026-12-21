import assert from 'node:assert/strict'
import test from 'node:test'
import { projectHistoryPreview } from '../src/projectHistoryPreview'
import type { ProjectHistoryInput } from '../src/projectHistoryPreview'

const input: ProjectHistoryInput = {
  language: 'en', visible: true, historyProjectId: null,
  projects: [
    { id: 'active', title: 'Active project', status: 'open', version: '2' },
    { id: 'archive', title: 'Archived project', status: 'archived', version: '5' },
  ],
  tasks: [
    { id: 'task-open', projectId: 'active', title: 'Open task', status: 'open' },
    { id: 'task-done', projectId: 'archive', title: 'Completed task', status: 'completed' },
  ],
  goals: [
    { id: 'manual', projectId: 'archive', title: 'میل‌نشان آزمایشی', source: 'manual', milestoneDay: '2027-01-03' },
    { id: 'finance', projectId: 'active', title: 'Savings', source: 'finance', milestoneDay: null },
  ],
  pending: { taskId: 'task-open', targetProjectId: 'archive', reviewedVersion: '4' },
}

test('lists open and archived projects in both languages and opens history explicitly', () => {
  const ordinary = projectHistoryPreview(input)
  assert.equal(ordinary.state, 'ready')
  assert.deepEqual(ordinary.projects.map(project => [project.id, project.status, project.statusLabel]),
    [['active', 'open', 'Open'], ['archive', 'archived', 'Archived']])
  assert.equal(ordinary.history, null)

  const history = projectHistoryPreview({ ...input, language: 'fa', historyProjectId: 'archive' })
  assert.equal(history.state, 'ready')
  assert.equal(history.dir, 'rtl')
  assert.deepEqual(history.projects.map(project => project.statusLabel), ['باز', 'بایگانی‌شده'])
  assert.deepEqual(history.history?.tasks.map(task => [task.id, task.statusLabel]), [['task-done', 'انجام‌شده']])
  assert.deepEqual(history.history?.goals.map(goal => [goal.id, goal.milestoneDay]), [['manual', '2027-01-03']])
})

test('distinguishes hidden, empty and visible archived data and retains pending task ID', () => {
  const hidden = projectHistoryPreview({ ...input, visible: false, historyProjectId: 'archive' })
  assert.deepEqual(hidden, { state: 'hidden', pendingTaskId: 'task-open' })
  const empty = projectHistoryPreview({ ...input, projects: [], tasks: [], goals: [] })
  assert.deepEqual(empty, { state: 'empty', pendingTaskId: 'task-open' })
  const archived = projectHistoryPreview({ ...input, projects: [input.projects[1]] })
  assert.equal(archived.state, 'ready')
  assert.equal(archived.projects[0].status, 'archived')
})

test('holds stale and archived links and preserves the draft identity and version', () => {
  const original = structuredClone(input)
  const model = projectHistoryPreview(input)
  assert.equal(model.state, 'ready')
  assert.deepEqual(model.pending, { ...input.pending, state: 'review', reasons: ['stale', 'archived'] })
  assert.deepEqual(input, original)
  const currentArchive = projectHistoryPreview({
    ...input, pending: { taskId: 'task-open', targetProjectId: 'archive', reviewedVersion: '5' },
  })
  assert.equal(currentArchive.state, 'ready')
  assert.deepEqual(currentArchive.pending?.reasons, ['archived'])
})

test('disables manual input for Finance goals and never computes progress', () => {
  const active = projectHistoryPreview({ ...input, historyProjectId: 'active' })
  assert.equal(active.state, 'ready')
  assert.equal(active.history?.goals[0].manualInput, false)
  const archived = projectHistoryPreview({ ...input, historyProjectId: 'archive' })
  assert.equal(archived.state, 'ready')
  assert.equal(archived.history?.goals[0].manualInput, true)
})
