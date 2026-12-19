import { build } from 'vite'
import { Resvg } from '@resvg/resvg-js'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

for (const size of [192, 512]) {
  const logo = new Resvg(readFileSync('dist/mark.svg'), { fitTo: { mode: 'width', value: size } })
  writeFileSync(`dist/icon-` + size + '.png', logo.render().asPng())
}
const runtimes = [
  ...Object.keys(JSON.parse(readFileSync('package.json', 'utf8')).dependencies),
  'scheduler',
]
const notices = runtimes.map((name) => {
  const dir = 'node_modules/' + name
  const pkg = JSON.parse(readFileSync(dir + '/package.json', 'utf8'))
  return name + ' ' + pkg.version + '\n\n' + readFileSync(dir + '/LICENSE', 'utf8').trim()
})
writeFileSync('dist/THIRD-PARTY-NOTICES.txt', notices.join('\n\n---\n\n') + '\n')
const files = readdirSync('dist', { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && f.name !== 'sw.js')
  .map((f) => f.parentPath.replaceAll('\\', '/').slice('dist'.length) + '/' + f.name)
  .sort()
const digest = createHash('sha256')
const [{ output }] = await build({
  configFile: false, publicDir: false,
  build: {
    write: false, target: 'es2022',
    lib: { entry: 'src/sync/worker.ts', name: 'HamrahWorker', formats: ['iife'] },
  },
})
const worker = readFileSync('scripts/sw.js', 'utf8') + '\n;\n' + output[0].code
digest.update(worker)
for (const path of files) digest.update(path).update(readFileSync('dist' + path))
writeFileSync(
  'dist/sw.js',
  worker
    .replace('__VERSION__', digest.digest('hex').slice(0, 20))
    .replace('__FILES__', JSON.stringify(files)),
)
