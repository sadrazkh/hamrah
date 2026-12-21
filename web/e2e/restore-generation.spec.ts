import { test, expect } from '@playwright/test'

test('a missing old payment receipt requires explicit review and never posts', async ({page}) => {
  const workspaceId = crypto.randomUUID(), epoch = crypto.randomUUID()
  const actor = {workspaceIds:[workspaceId], userId:crypto.randomUUID(), deviceId:crypto.randomUUID(),sessionId:crypto.randomUUID()}
  const intent = {kind:'entry',epoch:crypto.randomUUID(),operationId:crypto.randomUUID(),entityId:crypto.randomUUID()}
  const writes:string[] = []
  await page.route('**/v1/**',async route=>{
    const req = route.request()
    const path = new URL(req.url()).pathname.slice(4)
    if (path === 'auth/session') return route.fulfill({json:actor})
    if (path === 'auth/csrf') return route.fulfill({json:{token:'test'}})
    if (path === 'capabilities') return route.fulfill({json:{supportedSchemas:[1],supportedCommands:['RecordExpense']}})
    const base = {workspaceId,epoch,schemaVersion:1}
    if (path === 'sync/snapshot') return route.fulfill({json:{...base,records:[],asOfRevision:'0',finalCursor:'base'}})
    if (path === 'sync/changes') return route.fulfill({json:{...base,batches:[],hasMore:false,nextCursor:'current'}})
    if (path === 'sync/ack') return route.fulfill({status:204})
    if (path === 'sync/receipts/'+intent.operationId) return route.fulfill({status:404,json:{code:'receipt.missing'}})
    if (req.method() === 'POST') writes.push(path)
    return route.fulfill({status:404})
  })
  await page.goto('/')
  await page.evaluate(({key,intent})=>new Promise<void>((resolve,reject)=>{
    const req = indexedDB.open('hamrah-ledger-operations',1)
    req.onupgradeneeded = ()=> req.result.createObjectStore('writes')
    req.onerror = ()=>reject(req.error)
    req.onsuccess = ()=>{
      const tx = req.result.transaction('writes','readwrite')
      tx.objectStore('writes').add(intent,key)
      tx.oncomplete = ()=>{req.result.close(); resolve()}
      tx.onabort = ()=>reject(tx.error)
    }
  }),{key:actor.userId+'/'+workspaceId,intent})
  await page.getByTestId('cloud-open').click()
  await page.getByTestId('finance-recover').click()
  await expect(page.getByTestId('finance-unresolved')).toContainText(intent.entityId)
  await expect(page.getByTestId('finance-new')).toHaveCount(0)
  await page.getByTestId('finance-resolve').click()
  await expect(page.getByTestId('finance-new')).toBeEnabled()
  expect(writes).toEqual([])
})
