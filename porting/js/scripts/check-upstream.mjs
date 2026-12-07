import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const pin = readFileSync(new URL('../../upstream-commit.txt', import.meta.url), 'utf8').trim()
const cwd = fileURLToPath(new URL('../../../source/', import.meta.url))
const git = (...args) => execFileSync('git', ['--no-optional-locks', ...args], { cwd, encoding: 'utf8' }).trim()
const actual = git('rev-parse', 'HEAD')
if (actual !== pin || git('status', '--porcelain', '--untracked-files=no')) {
  throw new Error(`需要在 source/ 干净检出 ${pin}，当前提交为 ${actual}。`)
}

const [artifact, outDir] = process.argv.slice(2)
if (artifact) {
  const entry = { spa: 'index.html', 'extension-preload': 'extension-preload.js' }[artifact]
  if (!entry) throw new Error(`未知的构建产物 ${artifact}`)
  const dir = outDir ? path.resolve(outDir) : fileURLToPath(new URL(`../dist/${artifact}/`, import.meta.url))
  if (!existsSync(path.join(dir, entry))) throw new Error(`构建产物缺少 ${path.join(dir, entry)}`)
  writeFileSync(path.join(dir, 'upstream-commit.txt'), `${actual}\n`)
}
