import { expect, test, type Page } from '@playwright/test'

const provider = 'speech.example.invalid'
const syntheticClip = 'Synthetic clip for interruption'
const lateTranscript = 'رونوشت آزمایشی دیررس'
const seedText = 'فردا'
const editedText = 'فردا ساعت نه'
const workspaceId = '00000000-0000-4000-8000-000000000001'

function gate() {
  let release!: () => void
  const ready = new Promise<void>(resolve => { release = resolve })
  return { ready, release }
}

async function setupSpeech(page: Page) {
  const mockResponse = gate()
  const uploads: unknown[] = []
  const unexpected: string[] = []
  const replica = { workspaceId, epoch: 'example', schemaVersion: 1 }
  await page.route('**/*', async route => {
    const request = route.request()
    const { origin, pathname } = new URL(request.url())
    if (origin === 'http://127.0.0.1:4189' && !pathname.startsWith('/v1/')) {
      if (request.method() === 'GET') return route.continue()
    }
    if (origin === 'http://127.0.0.1:4189') {
      const method = request.method()
      if (method === 'GET' && pathname === '/v1/auth/session') return route.fulfill({
        json: { userId: 'owner', deviceId: 'browser', sessionId: 'session', workspaceIds: [workspaceId] },
      })
      if (method === 'GET' && pathname === '/v1/capabilities') return route.fulfill({
        json: { supportedSchemas: [1], supportedCommands: ['CaptureText', 'RecordExpense'] },
      })
      if (method === 'GET' && pathname === '/v1/sync/snapshot') return route.fulfill({
        json: { ...replica, records: [], finalCursor: 'zero', asOfRevision: '0' },
      })
      if (method === 'GET' && pathname === '/v1/sync/changes') return route.fulfill({
        json: { ...replica, batches: [], nextCursor: 'zero', hasMore: false },
      })
      // The account asks whether a recovery code exists. This server predates that route.
      if (method === 'GET' && pathname === '/v1/auth/recovery-code') return route.fulfill({ status: 404 })
      if (method === 'GET' && pathname === '/v1/auth/csrf') return route.fulfill({ json: { token: 'test-token' } })
      if (method === 'POST' && pathname === '/v1/sync/ack') return route.fulfill({ status: 204 })
      if (pathname === '/v1/assistant/transcribe') {
        if (method === 'GET') return route.fulfill({ json: { provider } })
        if (method === 'POST') {
          uploads.push(request.postDataJSON())
          await mockResponse.ready
          return route.fulfill({ json: { text: lateTranscript } })
        }
      }
    }
    unexpected.push(`${request.method()} ${pathname}`)
    return route.abort()
  })
  await page.addInitScript(clip => {
    const counts = { acquired: 0, released: 0 }
    const show = () => {
      document.documentElement.dataset.acquiredTracks = String(counts.acquired)
      document.documentElement.dataset.releasedTracks = String(counts.released)
    }
    Object.defineProperty(navigator, 'mediaDevices', { value: {
      getUserMedia: async () => {
        const tracks = Array.from({ length: 2 }, () => {
          let released = false
          return { stop: () => {
            if (released) return
            released = true
            counts.released += 1
            show()
          } }
        })
        counts.acquired += tracks.length
        show()
        return { getTracks: () => tracks }
      },
    } })
    class Recorder {
      static isTypeSupported(type: string) { return type === 'audio/webm' }
      state = 'inactive'
      ondataavailable?: (event: {data: Blob}) => void
      onstop?: () => void
      start() { this.state = 'recording' }
      stop() {
        this.state = 'inactive'
        queueMicrotask(() => {
          this.ondataavailable?.({ data: new Blob([clip]) })
          this.onstop?.()
        })
      }
    }
    Object.defineProperty(window, 'MediaRecorder', { value: Recorder })
  }, syntheticClip)

  const text = page.getByTestId('assistant-text')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const voice = page.getByText(provider, { exact: true }).locator('../..')
  return {
    text, button, voice, mockResponse, uploads, unexpected,
    async open() {
      await page.goto('/')
      await page.getByTestId('cloud-open').click()
      await page.getByTestId('assistant-open').click()
      await text.fill(seedText)
      await button('گفتار آنلاین').click()
      await expect(voice).toBeVisible()
    },
    async record() {
      await button('شروع ضبط').click()
      await expect(page.locator('html')).toHaveAttribute('data-acquired-tracks', '2')
      await button('پایان ضبط').click()
      await expect(button('ارسال همین ضبط برای تبدیل')).toBeVisible()
      await expect(page.locator('html')).toHaveAttribute('data-released-tracks', '2')
    },
  }
}

test('discarding a recorded clip before approval releases every track and uploads nothing', async ({ page }) => {
  const speech = await setupSpeech(page)
  try {
    await speech.open()
    await speech.record()
    expect(speech.uploads).toEqual([])
    await speech.voice.getByRole('button', { name: 'بستن', exact: true }).click()
    await speech.button('گفتار آنلاین').click()
    await expect(speech.button('شروع ضبط')).toBeEnabled()
    await expect(speech.button('ارسال همین ضبط برای تبدیل')).toHaveCount(0)
    await expect(speech.text).toHaveValue(seedText)
    expect(speech.uploads).toEqual([])
    expect(speech.unexpected).toEqual([])
  } finally {
    speech.mockResponse.release()
  }
})

test('closing the reviewed clip while its one approved upload waits ignores the late transcript', async ({ page }) => {
  const speech = await setupSpeech(page)
  try {
    await speech.open()
    await speech.record()
    expect(speech.uploads).toEqual([])
    await speech.button('ارسال همین ضبط برای تبدیل').click()
    await expect.poll(() => speech.uploads.length).toBe(1)
    await expect(speech.text).toHaveValue(seedText)
    await speech.text.fill(editedText)
    await speech.voice.getByRole('button', { name: 'بستن پنجره، ارسال ادامه می‌یابد', exact: true }).click()
    await speech.button('گفتار آنلاین').click()
    await expect(speech.button('شروع ضبط')).toBeEnabled()

    const response = page.waitForResponse(reply =>
      reply.request().method() === 'POST' && reply.url().endsWith('/v1/assistant/transcribe'))
    speech.mockResponse.release()
    expect(await (await response).json()).toEqual({ text: lateTranscript })
    // Wait for a browser render after the late response data arrives.
    await page.evaluate(() => new Promise<void>(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    await expect(page.getByText(lateTranscript, { exact: true })).toHaveCount(0)
    await expect(speech.button('درج برای ویرایش')).toHaveCount(0)
    await expect(speech.button('شروع ضبط')).toBeEnabled()
    await expect(speech.text).toHaveValue(editedText)
    await expect(page.locator('html')).toHaveAttribute('data-released-tracks', '2')
    expect(speech.uploads).toEqual([{
      provider, locale: 'fa-IR', format: 'webm', allowExternalProcessing: true,
      audio: Buffer.from(syntheticClip).toString('base64'),
    }])
    expect(speech.unexpected).toEqual([])
  } finally {
    speech.mockResponse.release()
  }
})
