import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import test from 'node:test'
import type { CloudData } from '../src/sync/cloud'
import { CloudProjects } from '../src/ui/CloudProjects'

test('connected project selector uses active server state and initially hides archived projects', () => {
  const values = [
    {id:'one',kind:'project',action:'upsert' as const,version:'1',value:{state:'active',title:'Current project'}},
    {id:'two',kind:'project',action:'upsert' as const,version:'1',value:{state:'archived',title:'Archived sample'}},
  ]
  const cloud: CloudData = {workspaceId:'workspace',epoch:'epoch',deviceId:'device',revision:'5',cursor:'cursor',
    rows:new Map(values.map(row => ['project/'+row.id,row]))}
  const markup = renderToStaticMarkup(createElement(CloudProjects,{cloud,t:(_fa,en)=>en}))
  assert.match(markup,/Current project/)
  assert.doesNotMatch(markup,/Archived sample/)
  assert.match(markup,/Show archived projects/)
})
