import { createHash } from 'node:crypto'
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import vue from '@vitejs/plugin-vue'
import { defineConfig, type Plugin } from 'vite'

/** Writes the list of all files into the service worker, so that all of them are kept in the phone. */
let out = 'dist'
const offline = (): Plugin => ({
  name: 'offline',
  apply: 'build',
  configResolved(config) { out = config.build.outDir },
  closeBundle() {
    // The files of the cities are made by cities/run.sh; the browser tests bring their own small town.
    const cities = process.env['CITIES'] ?? 'cities/out'
    if (existsSync(cities)) cpSync(cities, `${out}/cities`, { recursive: true })
    const files = readdirSync(out, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile()).map((f) => `${f.parentPath}/${f.name}`.slice(out.length + 1))
      .filter((f) => !f.startsWith('cities/') && f !== 'sw.js' && f !== 'cover.png').sort()
    const version = createHash('sha256')
    for (const f of files) version.update(readFileSync(`${out}/${f}`))
    const list = files.map((f) => (f === 'index.html' ? './' : `./${f}`))
    const text = readFileSync(`${out}/sw.js`, 'utf8').replace("['./'] /* filled in by the build */", JSON.stringify(list)).replace('doroga-app-dev', `doroga-app-${version.digest('hex').slice(0, 10)}`)
    writeFileSync(`${out}/sw.js`, text)
  },
})

// Relative addresses: the site lives in a folder on GitHub Pages.
export default defineConfig({ base: './', plugins: [vue(), offline()], worker: { format: 'es' }, build: { target: 'es2022', assetsInlineLimit: 0 }, server: { port: 8130 } })
