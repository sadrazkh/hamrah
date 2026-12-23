import {expect, test} from '@playwright/test'
import guest from '../../tests/fixtures/guest.json' with {type:'json'}

for (const state of ['confirmed', 'conflict']) {
  test('lost payment after restoration retains the review until resolved: ' + state, async ({page}) => {
    const workspaceId = crypto.randomUUID()
    const actor = {workspaceIds:[workspaceId], userId:crypto.randomUUID(), deviceId:crypto.randomUUID(),
      sessionId:crypto.randomUUID()}
    const old = crypto.randomUUID(), restored = crypto.randomUUID()
    const wallet = crypto.randomUUID(), category = crypto.randomUUID(), target = crypto.randomUUID()
    const row = (kind:string, id:string, value:object) => ({kind,id,value,version:'1',action:'upsert'})
    const accounts = [
      row('ledger_account',wallet,{kind:'bank',name:'Wallet'}),
      row('ledger_account',target,{accountClass:'expense',name:'Cafe'}),
      row('category',category,{accountId:target,title:'Cafe'}),
    ]
    const writes:string[] = []
    let entryId = '', operationId = '', receiptReads = 0, completePages = 0
    await page.route('**/v1/**', async route => {
      const req = route.request()
      const url = new URL(req.url())
      const path = url.pathname.slice(4)
      const json = (response:object) => route.fulfill({json:response})
      const base = {workspaceId, epoch:operationId ? restored : old, schemaVersion:1}
      if (path === 'auth/session') return json(actor)
      if (path === 'auth/csrf') return json({token:'fixture'})
      if (path === 'capabilities') return json({supportedSchemas:[1],supportedCommands:['RecordExpense']})
      if (path === 'sync/ack') return route.fulfill({status:204})
      if (path === 'sync/snapshot') {
        if (!operationId) return json({...base,records:accounts,asOfRevision:'40',finalCursor:'old'})
        if (!url.searchParams.has('pageToken'))
          return json({...base,records:accounts,asOfRevision:'1',nextPageToken:'payment'})
        expect(url.searchParams.get('pageToken')).toBe('payment')
        completePages++
        return json({...base,asOfRevision:'1',finalCursor:'new',records:[
          row('entry',entryId,{kind:'expense',operationId,description:'Restored purchase',businessDate:'2026-12-17'}),
          row('posting','first',{entryId,accountId:target,lineNo:1,amount:'2500000',side:'debit'}),
          row('posting','second',{entryId,accountId:wallet,lineNo:2,amount:'2500000',side:'credit'}),
        ]})
      }
      if (path === 'sync/changes') {
        if (operationId && url.searchParams.get('cursor') === 'old')
          return route.fulfill({status:409,json:{code:'sync.epoch_changed'}})
        return json({...base,batches:[],hasMore:false,nextCursor:operationId ? 'new' : 'old'})
      }
      if (path === 'sync/push') {
        const commands = req.postDataJSON().commands
        writes.push(...commands.map((cmd:{type:string}) => cmd.type))
        const [command] = commands
        expect(command.payload.amount).toBe('2500000')
        operationId = command.operationId
        entryId = command.entityId
        return route.abort('connectionreset')
      }
      if (operationId && path === 'sync/receipts/' + operationId) {
        expect(url.searchParams.get('workspaceId')).toBe(workspaceId)
        if (++receiptReads === 1) return route.abort('connectionreset')
        return json({status:'accepted',operationId,epoch:old,revision:'41',
          entityId:state === 'confirmed' ? entryId : crypto.randomUUID()})
      }
      if (req.method() !== 'GET') writes.push(path)
      return route.fulfill({status:404})
    })
    const id = (key:string) => page.getByTestId(key)
    await page.clock.setFixedTime(new Date(guest.capturedAt))
    const guestTasks = () => page.evaluate(() => new Promise<string[]>((resolve, reject) => {
      const request = indexedDB.open('hamrah-local')
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result
        const rows = db.transaction('tasks').objectStore('tasks').getAll()
        rows.onsuccess = () => resolve(rows.result.map(task => task.title))
        rows.onerror = () => reject(rows.error)
        db.close()
      }
    }))
    await page.goto('/')
    await page.locator('#message').fill(guest.cases[0].text)
    await id('review').click()
    await id('save-task').click()
    await expect.poll(guestTasks).toEqual([guest.cases[0].taskTitle])
    await id('cloud-open').click()
    await id('finance-new').click()
    await id('finance-source').selectOption(wallet)
    await id('finance-target').selectOption(category)
    await id('finance-amount').fill('250000')
    await id('finance-review').click()
    await id('finance-confirm').click()
    await expect(id('finance-recover')).toBeEnabled()
    expect(receiptReads).toBe(1)
    await id('finance-recover').click()
    const review = id('finance-' + state)
    await expect(review).toContainText(entryId)
    expect(completePages).toBe(1)
    expect(writes).toEqual(['RecordExpense'])
    await expect(id('cloud-expense')).toHaveCount(1)
    await expect(id('cloud-expense')).toContainText('Restored purchase')
    await page.reload()
    await expect.poll(guestTasks).toEqual([guest.cases[0].taskTitle])
    await id('cloud-open').click()
    await expect(review).toContainText(entryId)
    await expect(id('finance-new')).toHaveCount(0)
    await expect(id('cloud-expense')).toHaveCount(1)
    await expect(id('cloud-wallet')).toContainText(new Intl.NumberFormat('fa-IR').format(-250000))
    if (state === 'confirmed') {
      await id('finance-resolve').click()
      await expect(id('finance-new')).toBeEnabled()
    } else {
      await expect(id('finance-conflict')).toBeVisible()
    }
    expect(receiptReads).toBe(2)
    expect(writes).toEqual(['RecordExpense'])
  })
}
