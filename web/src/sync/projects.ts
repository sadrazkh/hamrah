import type { CloudData } from './cloud'
import { validDay } from '../planning/calendar'
import { uuid7 } from '../ids'

export type ProjectLink = {
  type:'SetTaskProject'; epoch:string; id:string; baseVersion:string; title:string
  projectId:string; projectVersion:string; projectTitle:string; unlink:boolean
}

export function linkFor(data:CloudData, taskId:string, projectId:string, unlink=false):ProjectLink | undefined {
  const task=data.rows.get('task/'+taskId)
  const project=data.rows.get('project/'+projectId)
  if (!task || !project || !task.value || typeof task.value.title!=='string' ||
      project.value?.state!=='active' || typeof project.value.title!=='string' ||
      (unlink ? task.value.projectId!==projectId : task.value.projectId!=null)) return
  return {type:'SetTaskProject',epoch:data.epoch,id:taskId,baseVersion:task.version,title:task.value.title,
    projectId,projectVersion:project.version,projectTitle:project.value.title,unlink}
}

export function linkCurrent(data:CloudData, change:ProjectLink) {
  const current=linkFor(data,change.id,change.projectId,change.unlink)
  return current && current.epoch===change.epoch && current.projectVersion===change.projectVersion &&
    current.baseVersion===change.baseVersion && current.title===change.title && current.projectTitle===change.projectTitle
}

export function linkCommand(d:ProjectLink,operationId=uuid7()) {
  const payload=d.unlink?{unlink:true}:{projectId:d.projectId,projectVersion:d.projectVersion}
  return {type:d.type,entityId:d.id,baseVersion:d.baseVersion,operationId,payload}
}

export function counter(input:string) {
  const value=input.trim().replace(/[۰-۹٠-٩]/g,c=>String(c.charCodeAt(0)&15))
  if (!/^[0-9]{1,19}$/.test(value)) return
  const n=BigInt(value)
  if (n>0n && n<=9223372036854775807n) return String(n)
}

export function progressCommand(cloud:CloudData,id:string,version:string,input:string,milestoneDay:string) {
  const goal=cloud.rows.get('goal/'+id)
  const g=goal?.value
  const delta=counter(input)
  if (!goal || goal.version!==version || g?.source!=='manual' || !delta || !validDay(milestoneDay) ||
      typeof g.manualTotal!=='string' || !/^\d{1,19}$/.test(g.manualTotal) ||
      BigInt(g.manualTotal)+BigInt(delta)>9223372036854775807n ||
      (g.projectId!=null && cloud.rows.get('project/'+g.projectId)?.value?.state!=='active')) return
  return {type:'LogGoalProgress',entityId:id,baseVersion:goal.version,operationId:uuid7(),payload:{delta,milestoneDay}}
}
