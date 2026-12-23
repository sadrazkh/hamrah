import { useState } from 'react'
import { uuid7 } from '../ids'
import { validDay } from '../planning/calendar'
import { counter, linkCommand, linkFor, progressCommand, type ProjectLink } from '../sync/projects'
import type { Send } from './CloudPlanning'
import { Changed, useSeen } from './editing'
import type { CloudData } from '../sync/cloud'

type Props = { cloud: CloudData; t: (fa: string, en: string) => string
  commands?: readonly string[]; disabled?: boolean; send?: Send; stage?: (link:ProjectLink)=>void
}

export function CloudProjects(props: Props) {
  const {cloud,t,commands=[],disabled,send}=props
  const [selected, select] = useState('')
  const [archived, showArchived] = useState(false)
  const rows = [...cloud.rows.values()]
  const projects = rows.filter(row => row.kind === 'project' &&
    (row.value?.state === 'active' || archived && row.value?.state === 'archived'))
  const project = projects.find(row => row.id === selected)
  const tasks = rows.filter(row => row.kind === 'task' && row.value?.projectId === project?.id && project)
  const goals = rows.filter(row => row.kind === 'goal' && row.value?.projectId === project?.id && project)

  return <details data-testid="projects">
    <summary>{t('پروژه‌ها و اهداف', 'Projects and goals')}</summary>
    <div className="cloud-stack">
      <label>
        <input type="checkbox" checked={archived} onChange={event => showArchived(event.target.checked)} />
        {t('نمایش پروژه‌های بایگانی‌شده', 'Show archived projects')}
      </label>
      {send && commands.includes('CreateProject') && <CreateRecord {...props}/>}
      {projects.length === 0 && <p>{t('پروژه‌ای برای نمایش نیست.', 'No projects to show.')}</p>}
      {projects.length > 0 && <label>{t('پروژه', 'Project')}
        <select data-testid="project-picker" value={project?.id ?? ''} onChange={event => select(event.target.value)}>
          <option value="">{t('انتخاب پروژه', 'Select a project')}</option>
          {projects.map(row => <option key={row.id} value={row.id}>{String(row.value?.title)}</option>)}
        </select>
      </label>}
      {project && <>
        <strong><bdi>{String(project.value?.title)}</bdi></strong>
        <div>{project.value?.state === 'archived' ? t('بایگانی‌شده', 'Archived') : t('فعال', 'Active')}</div>
        {!!project.value?.startsOn && <div>{t('شروع', 'Start')} · <bdi>{String(project.value.startsOn)}</bdi></div>}
        {!!project.value?.dueOn && <div>{t('مهلت', 'Due')} · <bdi>{String(project.value.dueOn)}</bdi></div>}
        {project.value?.state==='active' && <section key={project.id} className="cloud-stack">
          {send && commands.includes('ArchiveProject') &&
            <button disabled={disabled} data-testid="project-archive" onClick={()=>{
              if(window.confirm(t('ارتباط کارها و ثبت پیشرفت برای این پروژه بسته می‌شود. بایگانی شود؟',
                'Archive this project? Task links and progress will be frozen.')+' '+String(project.value?.title)))
                send({type:'ArchiveProject',operationId:uuid7(),entityId:project.id,baseVersion:project.version,
                  payload:{}},()=>select(''))
            }}>{t('بایگانی پروژه','Archive project')}</button>}
          {commands.includes('SetTaskProject') && <Membership {...props} projectId={project.id}/>}
          {send && commands.includes('CreateGoal') && <CreateRecord {...props} project={project}/>}
        </section>}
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
          return <section className="cloud-stack" key={goal.id}>
            <strong><bdi>{String(goal.value?.title)}</bdi></strong>
            <div>{t('هدف', 'Target')} · <bdi>{String(goal.value?.target)} {String(goal.value?.unit)}</bdi></div>
            {!!goal.value?.dueOn && <small>{t('مهلت','Due')} · <bdi>{String(goal.value.dueOn)}</bdi></small>}
            {goal.value?.source === 'manual' && <>
              <div>{t('پیشرفت', 'Progress')} · <bdi>{String(goal.value.manualTotal)}</bdi></div>
              {project.value?.state==='active' && send && commands.includes('LogGoalProgress') &&
                <Progress key={goal.id} {...props} id={goal.id} version={goal.version}/>}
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

function Membership({cloud,t,disabled,stage,send,projectId}:Props & {projectId:string}){
  const [selected,select]=useState('')
  const options=[...cloud.rows.values()].flatMap(task=>{
    if(task.kind!=='task') return []
    const link=linkFor(cloud,task.id,projectId,task.value?.projectId===projectId)
    return link?[{key:task.id+'/'+task.version,link,day:String(task.value?.dueDate??'')}]:[]
  })
  const chosen=options.find(option=>option.key===selected)
  if(!options.length) return null
  return <>
    <label>{t('ارتباط کار با پروژه','Task membership')}
      <select value={chosen?.key??''} disabled={disabled} data-testid="project-task" onChange={e=>select(e.target.value)}>
        <option value="">{t('انتخاب کار','Choose a task')}</option>
        {options.map(({key,link,day})=><option key={key} value={key}>
          {[link.title,day,link.unlink?t('عضو پروژه','Linked'):t('بدون پروژه','Unassigned')].filter(Boolean).join(' · ')}
        </option>)}
      </select>
    </label>
    {chosen && <button disabled={disabled} data-testid="project-link" onClick={()=>{
      if(stage) { stage(chosen.link); select('') }
      else send?.(linkCommand(chosen.link),()=>select(''))
    }}>
      {chosen.link.unlink?t('جداسازی کار از پروژه','Unlink task'):t('اتصال کار به پروژه','Link task')}
      {stage && t(' در صف آفلاین',' in offline queue')}
    </button>}
  </>
}

function CreateRecord({t,send,disabled,project}:Props & {project?:{id:string;version:string}}){
  const [title,name]=useState('')
  const [start,begin]=useState('')
  const [due,end]=useState('')
  const [target,quantity]=useState('')
  const [unit,measure]=useState('')
  const [finance,setFinance]=useState(false)
  const amount=counter(target)
  const valid=title.trim() && (!due||validDay(due)) && (!start||validDay(start)) && (!due||!start||due>=start)
    && (!project||amount&&(finance||unit.trim()))
  const label=project?t('هدف جدید','New goal'):t('پروژهٔ جدید','New project')
  const {changed,accept}=useSeen(project?.version??'',[title,due,target,unit].some(Boolean)||finance)
  return <details>
    <summary>{label}</summary>
    <form className="cloud-stack" onSubmit={event=>{
      event.preventDefault()
      if(disabled || changed || !valid || !send) return
      const common={title:title.trim(),...(due && {dueOn:due})}
      const payload=project?{...common,projectId:project.id,projectVersion:project.version,
        source:finance?'finance':'manual',target:amount,unit:finance?'IRR':unit.trim()}:
        {...common,...(start && {startsOn:start})}
      send({type:project?'CreateGoal':'CreateProject',baseVersion:null,entityId:uuid7(),operationId:uuid7(),payload},
        ()=>{name('');begin('');end('');quantity('');measure('');setFinance(false)})
    }}>
      <label>{label}<input required maxLength={240} disabled={disabled} dir="auto" value={title}
        data-testid={project?'goal-title':'project-title'} onChange={e=>name(e.target.value)}/></label>
      {project?<>
        <label><input type="checkbox" checked={finance} disabled={disabled}
          onChange={e=>{setFinance(e.target.checked);quantity('');measure('')}}/>
          {t('پیشرفت از دفتر مالی','Ledger progress')}</label>
        <label>{finance?t('هدف به ریال','Target in IRR'):t('هدف عددی','Target count')}
          <input required inputMode="numeric" maxLength={19} value={target} disabled={disabled}
            onChange={e=>quantity(e.target.value)}/></label>
        {!finance && <label>{t('واحد','Unit')}<input value={unit} required maxLength={32} disabled={disabled}
          onChange={e=>measure(e.target.value)}/></label>}
      </>:<label>{t('شروع','Start')}<input type="date" disabled={disabled} value={start}
        onChange={e=>begin(e.target.value)}/></label>}
      <label>{t('مهلت','Due')}<input type="date" disabled={disabled} value={due} onChange={e=>end(e.target.value)}/></label>
      {changed && <Changed t={t} accept={accept}/>}
      <button disabled={disabled||changed||!valid}>{project?t('ثبت هدف','Save goal'):t('ثبت پروژه','Save project')}</button>
    </form>
  </details>
}

function Progress({cloud,t,disabled,send,id,version}:Props & {id:string;version:string}){
  const [delta,change]=useState('')
  const [day,date]=useState('')
  const {changed,accept}=useSeen(version,!!delta||!!day)
  return <form className="cloud-stack" onSubmit={e=>{
    e.preventDefault()
    const command=progressCommand(cloud,id,version,delta,day)
    if(command && !disabled && !changed) send?.(command,()=>{change('');date('')})
  }}>
    <label>{t('مقدار افزایش','Add progress')}<input inputMode="numeric" maxLength={19} required
      disabled={disabled} value={delta} onChange={e=>change(e.target.value)}/></label>
    <label>{t('تاریخ پیشرفت','Milestone day')}<input type="date" value={day} required
      disabled={disabled} onChange={e=>date(e.target.value)}/></label>
    {changed && <Changed t={t} accept={accept}/>}
    <button disabled={disabled||changed||!counter(delta)||!validDay(day)}>{t('ثبت پیشرفت','Log progress')}</button>
  </form>
}
