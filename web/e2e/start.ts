import { preview } from 'vite'

export default async function start() {
  const app = await preview({
    preview: { host: '127.0.0.1', port: 4189, strictPort: true },
  })
  return async () => {
    await app.close()
  }
}
