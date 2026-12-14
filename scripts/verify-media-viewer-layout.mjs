#!/usr/bin/env node
/**
 * 实机布局回归测试：应用内媒体查看器（MediaViewer）。
 *
 * 为什么需要它：查看器原先只给图片 `max-h-full`，而外层舞台没有确定高度，
 * 百分比 max-height 在 auto 高度父级上不生效，竖图会被弹窗裁掉上下两端。
 * 这类问题单元测试测不出来，必须在真实 Electron 渲染进程里量像素。
 *
 * 做法（不访问 Instagram，不碰真实用户数据）：
 *   1. 在临时目录生成多种宽高比的 PNG（竖图 / 横图 / 方图 / 全景 / 超长图 / 小图）；
 *   2. 用 `--user-data-dir` 启动一个隔离的应用实例，并向其 history 表写入
 *      这些文件的下载记录（只写临时目录里的夹具）；
 *   3. 通过 CDP 点击顶栏「下载历史」→ 第一条记录打开查看器；
 *   4. 逐张翻页，校验每张图都完整落在舞台内、保持原始宽高比、按可用空间
 *      等比放大到最大（不超过原始尺寸），且弹窗尺寸足够舒适；
 *   5. 断言计数条与顺序一致，所有夹具都被实际看到。
 *
 * 运行：npm run test:viewer
 * 调试：node scripts/verify-media-viewer-layout.mjs --no-build --keep
 */

import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'
import { DatabaseSync } from 'node:sqlite'

const require = createRequire(import.meta.url)
const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const args = new Set(process.argv.slice(2))
const skipBuild = args.has('--no-build')
const keepTemp = args.has('--keep')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// 覆盖真实使用中最容易出问题的比例：竖图最高（最容易被裁），全景最宽，
// 小图用于确认不会被无意义地放大到糊。
const FIXTURES = [
  { name: 'portrait-1080x1920.png', width: 1080, height: 1920 },
  { name: 'landscape-1920x1080.png', width: 1920, height: 1080 },
  { name: 'square-1080x1080.png', width: 1080, height: 1080 },
  { name: 'panorama-2400x800.png', width: 2400, height: 800 },
  { name: 'tall-800x2400.png', width: 800, height: 2400 },
  { name: 'small-320x240.png', width: 320, height: 240 }
]

// --------------------------------------------------------------------- PNG
const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii')
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  typeBuf.copy(out, 4)
  data.copy(out, 8)
  const crcBuf = Buffer.concat([typeBuf, data])
  out.writeUInt32BE(crc32(crcBuf), 8 + data.length)
  return out
}

/** 生成带边框和横向色带的 RGB PNG：裁切与否一眼可辨。 */
function makePng(width, height) {
  const stride = width * 3 + 1
  const raw = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    const row = y * stride
    raw[row] = 0 // filter: None
    for (let x = 0; x < width; x++) {
      const i = row + 1 + x * 3
      const border = x < 6 || y < 6 || x >= width - 6 || y >= height - 6
      if (border) {
        raw[i] = 255
        raw[i + 1] = 0
        raw[i + 2] = 255
      } else if (y < height * 0.12) {
        raw[i] = 220
        raw[i + 1] = 60
        raw[i + 2] = 50
      } else if (y > height * 0.88) {
        raw[i] = 40
        raw[i + 1] = 90
        raw[i + 2] = 220
      } else {
        raw[i] = 40 + Math.round((x / Math.max(1, width - 1)) * 80)
        raw[i + 1] = 150
        raw[i + 2] = 90 + Math.round((y / Math.max(1, height - 1)) * 80)
      }
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // truecolor
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

// --------------------------------------------------------------------- CDP
class Cdp {
  constructor(ws) {
    this.ws = ws
    this.nextId = 1
    this.pending = new Map()
    ws.addEventListener('message', (event) => {
      let msg
      try {
        msg = JSON.parse(typeof event.data === 'string' ? event.data : event.data.toString())
      } catch {
        return
      }
      if (!msg.id || !this.pending.has(msg.id)) return
      const { resolve, reject } = this.pending.get(msg.id)
      this.pending.delete(msg.id)
      if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`))
      else resolve(msg.result)
    })
    ws.addEventListener('close', () => {
      for (const { reject } of this.pending.values()) reject(new Error('CDP connection closed'))
      this.pending.clear()
    })
  }

  static connect(url, timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url)
      const timer = setTimeout(() => {
        ws.close()
        reject(new Error(`CDP connect timeout: ${url}`))
      }, timeoutMs)
      ws.addEventListener('open', () => {
        clearTimeout(timer)
        resolve(new Cdp(ws))
      })
      ws.addEventListener('error', () => {
        clearTimeout(timer)
        reject(new Error(`CDP connect failed: ${url}`))
      })
    })
  }

  call(method, params = {}, timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`CDP ${method} timeout`))
      }, timeoutMs)
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v) },
        reject: (e) => { clearTimeout(timer); reject(e) }
      })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  async evaluate(expression) {
    const result = await this.call('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true
    })
    if (result.exceptionDetails) {
      const detail = result.exceptionDetails.exception?.description ?? result.exceptionDetails.text
      throw new Error(`evaluate failed: ${detail}`)
    }
    return result.result?.value
  }

  close() {
    this.ws.close()
  }
}

async function waitFor(cdp, label, expression, timeoutMs = 15000, intervalMs = 100) {
  const deadline = Date.now() + timeoutMs
  let last
  while (Date.now() < deadline) {
    try {
      const value = await cdp.evaluate(expression)
      if (value) return value
      last = value
    } catch (e) {
      last = e.message
    }
    await sleep(intervalMs)
  }
  throw new Error(`等待超时：${label}（最后结果：${JSON.stringify(last)}）`)
}

// --------------------------------------------------------------- 测试装配
function runBuild() {
  console.log('[viewer-test] 构建应用…')
  // 直接调用 electron-vite 的 JS 入口：避免 `npm.cmd` + shell 在 Windows
  // 上的参数转义/弃用警告，也避免依赖 npm 是否在 PATH 里。
  const r = spawnSync(
    process.execPath,
    [join(repoRoot, 'node_modules/electron-vite/bin/electron-vite.js'), 'build'],
    { cwd: repoRoot, stdio: 'inherit' }
  )
  if (r.status !== 0) throw new Error(`electron-vite build 失败（退出码 ${r.status}）`)
}

async function waitForDebugPort(profileDir, child) {
  const portFile = join(profileDir, 'DevToolsActivePort')
  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    if (existsSync(portFile)) {
      const [port] = readFileSync(portFile, 'utf8').split(/\r?\n/)
      if (port && Number(port) > 0) return Number(port)
    }
    if (child.exitCode != null) throw new Error(`应用提前退出（code ${child.exitCode}）`)
    await sleep(200)
  }
  throw new Error('等待 DevTools 端口超时')
}

async function findPageTarget(port) {
  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`)
      const targets = await res.json()
      const page = targets.find(
        (t) => t.type === 'page' && /\/renderer\/index\.html/.test(t.url ?? '')
      )
      if (page?.webSocketDebuggerUrl) return page
    } catch {
      /* 应用还没起来 */
    }
    await sleep(250)
  }
  throw new Error('等待渲染进程调试目标超时')
}

function seedHistory(dbPath, imageDir) {
  const db = new DatabaseSync(dbPath)
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id TEXT,
        media_id TEXT,
        author TEXT,
        path TEXT,
        size INTEGER,
        created_at INTEGER NOT NULL
      );
    `)
    const insert = db.prepare(
      'INSERT INTO history (task_id, media_id, author, path, size, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
    const now = Date.now()
    FIXTURES.forEach((fixture, index) => {
      const path = join(imageDir, fixture.name)
      // created_at 递减：listHistory 按 created_at DESC，数组顺序即查看顺序
      insert.run(
        null,
        `viewer-fixture-${index}`,
        'viewer-fixture',
        path,
        statSync(path).size,
        now - index * 1000
      )
    })
  } finally {
    db.close()
  }
}

function measureExpression() {
  return `(() => {
    const stage = document.querySelector('[data-testid="media-viewer-stage"]')
    const img = stage?.querySelector('img') ?? null
    const dialog = document.querySelector('[role="dialog"]')
    if (!stage || !dialog) return null
    const rect = (el) => {
      const b = el.getBoundingClientRect()
      return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height }
    }
    const cs = stage ? getComputedStyle(stage) : null
    const stageRect = rect(stage)
    const pad = cs
      ? {
          left: parseFloat(cs.paddingLeft) || 0,
          right: parseFloat(cs.paddingRight) || 0,
          top: parseFloat(cs.paddingTop) || 0,
          bottom: parseFloat(cs.paddingBottom) || 0
        }
      : { left: 0, right: 0, top: 0, bottom: 0 }
    return {
      stage: stageRect,
      content: {
        left: stageRect.left + pad.left,
        top: stageRect.top + pad.top,
        right: stageRect.right - pad.right,
        bottom: stageRect.bottom - pad.bottom,
        width: stageRect.width - pad.left - pad.right,
        height: stageRect.height - pad.top - pad.bottom
      },
      img: img ? rect(img) : null,
      dialog: rect(dialog),
      naturalWidth: img?.naturalWidth ?? 0,
      naturalHeight: img?.naturalHeight ?? 0,
      complete: !!img?.complete,
      opacity: img ? parseFloat(getComputedStyle(img).opacity) : 0,
      display: img ? getComputedStyle(img).display : 'none',
      counter: document.querySelector('[data-testid="media-viewer-counter"]')?.textContent?.trim() ?? null,
      src: img?.currentSrc || img?.src || null,
      viewport: { width: innerWidth, height: innerHeight }
    }
  })()`
}

function assert(condition, message, context) {
  if (condition) return
  const err = new Error(message)
  err.context = context
  throw err
}

function verifyMeasurement(m, index, total) {
  const label = `第 ${index + 1}/${total} 张（${FIXTURES[index].name}）`
  assert(m.img, `${label}：查看器舞台中没有图片`, m)
  assert(m.complete && m.naturalWidth > 0 && m.naturalHeight > 0, `${label}：图片未完成解码`, m)
  assert(m.display !== 'none' && m.opacity >= 0.99, `${label}：图片不可见（opacity=${m.opacity}）`, m)
  assert(m.counter === `${index + 1} / ${total}`, `${label}：计数条为 ${m.counter}`, m)

  const vw = m.viewport.width
  const vh = m.viewport.height
  const tol = 1.5

  // 弹窗必须留在视口内，且足够大 —— 查看器不是小对话框。
  assert(m.dialog.left >= -tol && m.dialog.top >= -tol, `${label}：弹窗超出视口左上边界`, m)
  assert(m.dialog.right <= vw + tol && m.dialog.bottom <= vh + tol, `${label}：弹窗超出视口右下边界`, m)
  assert(m.dialog.width >= vw * 0.75, `${label}：查看器宽度仅 ${m.dialog.width}px（视口 ${vw}px），不够舒适`, m)
  assert(m.dialog.height >= vh * 0.75, `${label}：查看器高度仅 ${m.dialog.height}px（视口 ${vh}px），不够舒适`, m)

  // 图片必须完整落在舞台内容区内（含 8px 内边距），一个像素都不能被裁。
  assert(m.img.left >= m.content.left - tol, `${label}：图片左边被裁切`, m)
  assert(m.img.top >= m.content.top - tol, `${label}：图片上边被裁切`, m)
  assert(m.img.right <= m.content.right + tol, `${label}：图片右边被裁切`, m)
  assert(m.img.bottom <= m.content.bottom + tol, `${label}：图片下边被裁切`, m)

  // 宽高比不能变形。
  const naturalRatio = m.naturalWidth / m.naturalHeight
  const shownRatio = m.img.width / m.img.height
  assert(
    Math.abs(naturalRatio - shownRatio) / naturalRatio <= 0.005,
    `${label}：宽高比失真（原始 ${naturalRatio.toFixed(4)}，显示 ${shownRatio.toFixed(4)}）`,
    m
  )

  // 应当是「可用空间内的最大等比显示」：不能只显示一小块，也不能放大到超过原图。
  const scale = Math.min(m.content.width / m.naturalWidth, m.content.height / m.naturalHeight, 1)
  const expectedWidth = m.naturalWidth * scale
  const expectedHeight = m.naturalHeight * scale
  assert(
    Math.abs(m.img.width - expectedWidth) <= 2 && Math.abs(m.img.height - expectedHeight) <= 2,
    `${label}：未按可用空间完整显示（实际 ${m.img.width.toFixed(1)}×${m.img.height.toFixed(1)}，应为 ${expectedWidth.toFixed(1)}×${expectedHeight.toFixed(1)}）`,
    m
  )
}

async function saveFailureScreenshot(cdp, file) {
  try {
    await cdp.call('Page.enable')
    const shot = await cdp.call('Page.captureScreenshot', { format: 'png' })
    writeFileSync(file, Buffer.from(shot.data, 'base64'))
    return file
  } catch {
    return null
  }
}

// -------------------------------------------------------------------- main
async function main() {
  if (!skipBuild) runBuild()

  const tempRoot = mkdtempSync(join(tmpdir(), 'insdown-viewer-test-'))
  const profileDir = join(tempRoot, 'profile')
  const imageDir = join(tempRoot, 'images')
  mkdirSync(profileDir, { recursive: true })
  mkdirSync(imageDir, { recursive: true })
  for (const fixture of FIXTURES) {
    writeFileSync(join(imageDir, fixture.name), makePng(fixture.width, fixture.height))
  }
  seedHistory(join(profileDir, 'instadown.db'), imageDir)

  const electronPath = require('electron')
  const childEnv = { ...process.env }
  // 某些调试环境会把 Electron 本身当作 Node 运行；那会直接吞掉窗口。
  delete childEnv.ELECTRON_RUN_AS_NODE
  const child = spawn(
    electronPath,
    [repoRoot, `--user-data-dir=${profileDir}`, '--remote-debugging-port=0'],
    { cwd: repoRoot, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] }
  )
  let appOutput = ''
  child.stdout.on('data', (d) => { appOutput += d.toString() })
  child.stderr.on('data', (d) => { appOutput += d.toString() })

  let cdp = null
  let failed = false
  try {
    const port = await waitForDebugPort(profileDir, child)
    const target = await findPageTarget(port)
    cdp = await Cdp.connect(target.webSocketDebuggerUrl)

    await waitFor(
      cdp,
      '应用首屏',
      `document.readyState === 'complete' && !!document.querySelector('.titlebar-safe')`,
      30000
    )

    // 顶栏第一个按钮就是「下载历史」；按 aria-label 定位以避免依赖按钮顺序。
    const clickedHistory = await cdp.evaluate(`(() => {
      const bar = document.querySelector('.titlebar-safe')
      const buttons = bar ? [...bar.querySelectorAll('button')] : []
      const btn = buttons.find((b) => /history|历史/i.test(b.getAttribute('aria-label') ?? b.title ?? ''))
      if (!btn) return false
      btn.click()
      return true
    })()`)
    assert(clickedHistory, '未找到「下载历史」入口', null)

    await waitFor(
      cdp,
      '历史列表夹具',
      `document.querySelectorAll('[data-testid="history-item"]').length === ${FIXTURES.length}`,
      15000
    )

    const opened = await cdp.evaluate(`(() => {
      const first = document.querySelector('[data-testid="history-item"]')
      if (!first) return false
      first.click()
      return true
    })()`)
    assert(opened, '未能打开第一条历史记录', null)

    await waitFor(
      cdp,
      '媒体查看器',
      `!!document.querySelector('[data-testid="media-viewer-stage"]')`,
      15000
    )

    for (let i = 0; i < FIXTURES.length; i++) {
      // 等待当前图片解码完成且淡入结束。
      await waitFor(
        cdp,
        `第 ${i + 1} 张图片完成解码`,
        `(() => {
          const img = document.querySelector('[data-testid="media-viewer-stage"] img')
          if (!img || !img.complete || img.naturalWidth === 0) return false
          return parseFloat(getComputedStyle(img).opacity) >= 0.99
        })()`,
        20000
      )
      await sleep(350) // 等 300ms 透明度过渡与 150ms 缩放动画收尾
      const measurement = await cdp.evaluate(measureExpression())
      verifyMeasurement(measurement, i, FIXTURES.length)
      console.log(
        `[viewer-test] ✓ ${FIXTURES[i].name}: ${measurement.img.width.toFixed(0)}×${measurement.img.height.toFixed(0)} ` +
          `in ${measurement.content.width.toFixed(0)}×${measurement.content.height.toFixed(0)} stage`
      )

      if (i < FIXTURES.length - 1) {
        const previousSrc = measurement.src
        const advanced = await cdp.evaluate(`(() => {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
          return true
        })()`)
        assert(advanced, `第 ${i + 1} 张：无法发送翻页按键`, null)
        await waitFor(
          cdp,
          `翻到第 ${i + 2} 张`,
          `(() => {
            const img = document.querySelector('[data-testid="media-viewer-stage"] img')
            return !!img && (img.currentSrc || img.src) !== ${JSON.stringify(previousSrc)}
          })()`,
          10000
        )
      }
    }

    // 最后一张之后不能再前进，且仍是最后一张。
    await cdp.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))`)
    await sleep(250)
    const finalMeasure = await cdp.evaluate(measureExpression())
    assert(
      finalMeasure.counter === `${FIXTURES.length} / ${FIXTURES.length}`,
      `最后一张之后越界：计数条为 ${finalMeasure.counter}`,
      finalMeasure
    )

    console.log(`[viewer-test] 通过：${FIXTURES.length} 张夹具全部完整显示，弹窗与舞台尺寸达标`)
  } catch (e) {
    failed = true
    if (cdp) {
      const shot = await saveFailureScreenshot(cdp, join(tempRoot, 'failure.png'))
      if (shot) console.error(`[viewer-test] 失败截图：${shot}`)
    }
    console.error(`[viewer-test] 失败：${e.message}`)
    if (e.context) console.error('[viewer-test] 测量数据：', JSON.stringify(e.context, null, 2))
    if (appOutput.trim()) console.error('[viewer-test] 应用输出：\n' + appOutput.trim())
    throw e
  } finally {
    if (cdp) {
      try {
        await cdp.evaluate('window.close()')
      } catch {
        /* ignore */
      }
      await sleep(500)
      cdp.close()
    }
    if (child.exitCode == null) {
      if (process.platform === 'win32') {
        spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' })
      } else {
        child.kill('SIGTERM')
      }
    }
    await Promise.race([
      new Promise((resolve) => child.once('exit', resolve)),
      sleep(3000)
    ])
    if (!keepTemp && !failed) {
      try {
        rmSync(tempRoot, { recursive: true, force: true })
      } catch {
        /* Windows 上偶发文件占用，保留临时目录不致命 */
      }
    } else {
      console.error(`[viewer-test] 临时目录保留：${tempRoot}`)
    }
  }
}

main().catch(() => {
  process.exitCode = 1
})
