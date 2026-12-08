import fs from 'node:fs'
import { execSync } from 'node:child_process'
const repo = 'E:/大肥鱼/shihai'
const git = 'E:/super agent/.tools/MinGit/cmd/git.exe'
execSync('"' + git + '" add -A shell/ docs/', { cwd: repo, stdio: 'pipe' })
try { execSync('"' + git + '" commit -m "识海功能停用——Amikar 器官回归 DSH 原生运行时（维护者决定：识海功能不完善，器官先搬回 DSH 使用，等识海完善后再迁移回来）"' + '\n', { cwd: repo, encoding: 'utf8', stdio: 'pipe' }) } catch { }
execSync('"' + git + '" push', { cwd: repo, encoding: 'utf8', stdio: 'pipe' })
execSync('"' + git + '" bundle create "C:/Users/10113/Desktop/识海-latest.bundle" --all', { cwd: repo, stdio: 'pipe' })
const sha = execSync('"' + git + '" rev-parse --short HEAD', { cwd: repo, encoding: 'utf8' }).trim()
console.log('bundle @ ' + sha)
console.log(execSync('"' + git + '" status --short', { cwd: repo, encoding: 'utf8' }))
