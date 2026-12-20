import test from 'node:test'
import assert from 'node:assert/strict'
import { modelLines } from '../src/ui/TextModel'
import { capture } from '../src/sync/assistant'

test('model preview keeps two lines and never carries external consent to normal review',()=>{
  const text='یادآوری جلسه تیم\nخرج تاکسی ۲۰۰'
  const lines=modelLines(text)
  assert.deepEqual(lines,['یادآوری جلسه تیم','خرج تاکسی ۲۰۰'])
  const command=capture(lines.join('\n'), true)
  assert.equal(command.type,'CaptureText')
  assert.equal(Reflect.get(command.payload,'text'),text)
  assert.equal(Reflect.get(command.payload,'allowExternalProcessing'),false)
})

test('empty, malformed or oversized preview sets are not actionable',()=>{
  for(const text of ['','task\n','task\n \nexpense','task\nexpense\nextra','task\rnew'])
    assert.throws(()=>modelLines(text))
})
