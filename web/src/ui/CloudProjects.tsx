import { useState } from 'react'
import type { CloudData } from '../sync/cloud'

type Props = { cloud: CloudData; t: (fa: string, en: string) => string }

export function CloudProjects({cloud,t}: Props) {
  const [selected, select] = useState('')
  const [archived, showArchived] = useState(false)
  const rows = [...cloud.rows.values()]
  const projects = rows.filter(row => row.kind === 'project' &&
    (row.value?.state === 'active' || archived && row.value?.state === 'archived'))
  const project = projects.find(row => row.id === selected)
  const tasks = rows.filter(row => row.kind === 'task' && row.value?.projectId === project?.id && project)
  const goals = rows.filter(row => row.kind === 'goal' && row.value?.projectId === project?.id && project)

  return <details>
    <summary>{t('پروژه‌ها و اهداف', 'Projects and goals')}</summary>
    <div className="cloud-stack">
      <label>
        <input type="checkbox" checked={archived} onChange={event => showArchived(event.target.checked)} />
        {t('نمایش پروژه‌های بایگانی‌شده', 'Show archived projects')}
      </label>
      {projects.length === 0 && <p>{t('پروژه‌ای برای نمایش نیست.', 'No projects to show.')}</p>}
      {projects.length > 0 && <label>{t('پروژه', 'Project')}
        <select value={project?.id ?? ''} onChange={event => select(event.target.value)}>
          <option value="">{t('انتخاب پروژه', 'Select a project')}</option>
          {projects.map(row => <option key={row.id} value={row.id}>{String(row.value?.title)}</option>)}
        </select>
      </label>}
      {project && <>
        <strong><bdi>{String(project.value?.title)}</bdi></strong>
        <div>{project.value?.state === 'archived' ? t('بایگانی‌شده', 'Archived') : t('فعال', 'Active')}</div>
        {!!project.value?.startsOn && <div>{t('شروع', 'Start')} · <bdi>{String(project.value.startsOn)}</bdi></div>}
        {!!project.value?.dueOn && <div>{t('مهلت', 'Due')} · <bdi>{String(project.value.dueOn)}</bdi></div>}
        {tasks.length > 0 && <ul aria-label={t('کارهای پروژه', 'Project tasks')}>
          {tasks.map(task => <li key={task.id}>
            <bdi>{String(task.value?.title)}</bdi> · {task.value?.state === 'done' ? t('انجام شد', 'Done') : t('باز', 'Open')}
          </li>)}
        </ul>}
        {goals.map(goal => {
          const history = rows.filter(row => row.kind === 'goal_progress' && row.value?.goalId === goal.id &&
            typeof row.value.goalVersion === 'string' && /^[1-9][0-9]{0,18}$/.test(row.value.goalVersion))
            .sort((a,b) => {
              const first = BigInt(String(a.value?.goalVersion))
              const second = BigInt(String(b.value?.goalVersion))
              return first === second ? 0 : first > second ? -1 : 1
            })
          return <section key={goal.id}>
            <strong><bdi>{String(goal.value?.title)}</bdi></strong>
            <div>{t('هدف', 'Target')} · <bdi>{String(goal.value?.target)} {String(goal.value?.unit)}</bdi></div>
            {goal.value?.source === 'manual' && <>
              <div>{t('پیشرفت', 'Progress')} · <bdi>{String(goal.value.manualTotal)}</bdi></div>
              {history.length > 0 && <ol aria-label={t('سوابق پیشرفت', 'Progress history')}>
                {history.map(row => <li key={row.id}><bdi>{String(row.value?.milestoneDay)} · +{String(row.value?.delta)}</bdi></li>)}
              </ol>}
            </>}
            {goal.value?.source === 'finance' && <div>{t('منبع پیشرفت دفتر مالی است.', 'Progress comes from the ledger.')}</div>}
          </section>
        })}
      </>}
    </div>
  </details>
}
