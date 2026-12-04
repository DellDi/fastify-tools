import fs from 'node:fs'
import path from 'node:path'
import puppeteer, { Browser } from 'puppeteer-core'

/**
 * 站点缩略图：无头 Chromium 截图 → 经 delldi-upload MCP 申请预签名地址 →
 * PUT 到 OSS → 本地 .thumbnails.json 记录 slug → publicUrl 映射。
 *
 * 触发时机：部署/覆盖完成后、服务启动扫描补漏。全部为后台异步串行任务，
 * 不阻塞部署请求。
 */

export interface ThumbnailEntry {
  url: string
  updatedAt: number
}

type ThumbnailMap = Record<string, ThumbnailEntry>

const MAP_FILE = '.thumbnails.json'
const CAPTURE_WIDTH = 1024
const CAPTURE_HEIGHT = 576
const CAPTURE_TIMEOUT_MS = 20_000
const UPLOAD_MCP_URL = process.env.UPLOAD_MCP_URL || 'https://mcp.delldiagi.top/mcp'
const CHROMIUM_PATH = process.env.CHROMIUM_PATH || '/usr/bin/chromium-browser'

// ---------- 映射文件 ----------

export async function readThumbnailMap(sitesDir: string): Promise<ThumbnailMap> {
  try {
    const raw = await fs.promises.readFile(path.join(sitesDir, MAP_FILE), 'utf8')
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

async function writeThumbnailMap(sitesDir: string, map: ThumbnailMap): Promise<void> {
  const target = path.join(sitesDir, MAP_FILE)
  const tmp = `${target}.tmp`
  await fs.promises.writeFile(tmp, JSON.stringify(map))
  await fs.promises.rename(tmp, target)
}

export async function removeThumbnailMapping(sitesDir: string, slug: string): Promise<void> {
  const map = await readThumbnailMap(sitesDir)
  if (!(slug in map)) return
  delete map[slug]
  await writeThumbnailMap(sitesDir, map).catch(() => {})
}

// ---------- OSS 上传（delldi-upload MCP） ----------

interface UploadGrant {
  uploadUrl: string
  requiredHeaders: Record<string, string>
  publicUrl: string
}

function parseSseJson(payload: string): unknown {
  // streamable HTTP 响应为 SSE：取 data: 行拼接后按 JSON-RPC 解析
  const dataLines = payload
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trim())
  const text = dataLines.join('\n') || payload
  return JSON.parse(text)
}

async function requestUploadGrant(
  token: string,
  filename: string,
  size: number
): Promise<UploadGrant> {
  const res = await fetch(UPLOAD_MCP_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: {
        name: 'create_upload',
        arguments: { filename, mimeType: 'image/jpeg', size },
      },
    }),
  })
  if (!res.ok) throw new Error(`create_upload 请求失败: HTTP ${res.status}`)
  const rpc = (await parseSseJson(await res.text())) as {
    result?: { content?: Array<{ text?: string }> }
    error?: { message?: string }
  }
  const inner = rpc.result?.content?.[0]?.text
  if (!inner) throw new Error(`create_upload 返回异常: ${rpc.error?.message || '空结果'}`)
  return JSON.parse(inner) as UploadGrant
}

async function uploadToOss(grant: UploadGrant, body: Buffer): Promise<void> {
  const res = await fetch(grant.uploadUrl, {
    method: 'PUT',
    headers: grant.requiredHeaders,
    body,
  })
  if (!res.ok) throw new Error(`OSS PUT 失败: HTTP ${res.status}`)
}

// ---------- Chromium 截图 ----------

let browserPromise: Promise<Browser> | null = null

function getBrowser(): Promise<Browser> {
  if (!browserPromise) {
    browserPromise = puppeteer.launch({
      executablePath: CHROMIUM_PATH,
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--hide-scrollbars',
      ],
    })
    browserPromise.catch(() => {
      browserPromise = null
    })
  }
  return browserPromise
}

async function captureSite(url: string): Promise<Buffer> {
  const browser = await getBrowser()
  const page = await browser.newPage()
  try {
    await page.setViewport({ width: CAPTURE_WIDTH, height: CAPTURE_HEIGHT })
    try {
      await page.goto(url, { waitUntil: 'networkidle2', timeout: CAPTURE_TIMEOUT_MS })
    } catch {
      // 持续轮询的页面可能永远达不到 networkidle2，超时仍按已渲染内容截图
    }
    await new Promise((r) => setTimeout(r, 600))
    const shot = await page.screenshot({ type: 'jpeg', quality: 78 })
    return Buffer.from(shot)
  } finally {
    await page.close().catch(() => {})
  }
}

// ---------- 串行任务队列 ----------

interface CaptureJob {
  sitesDir: string
  baseDomain: string
  slug: string
  token: string
  log: (msg: string) => void
}

const queuedSlugs = new Set<string>()
let queueTail: Promise<void> = Promise.resolve()

async function closeBrowserIfIdle(): Promise<void> {
  if (queuedSlugs.size > 0 || !browserPromise) return
  const browser = await browserPromise.catch(() => null)
  browserPromise = null
  await browser?.close().catch(() => {})
}

async function runCaptureJob(job: CaptureJob): Promise<void> {
  const url = `https://${job.slug}.${job.baseDomain}`
  try {
    const image = await captureSite(url)
    const grant = await requestUploadGrant(job.token, `pages-thumb-${job.slug}.jpg`, image.length)
    await uploadToOss(grant, image)
    const map = await readThumbnailMap(job.sitesDir)
    map[job.slug] = { url: grant.publicUrl, updatedAt: Date.now() }
    await writeThumbnailMap(job.sitesDir, map)
    job.log(`[pages-thumb] ${job.slug} 缩略图已更新`)
  } catch (err) {
    job.log(`[pages-thumb] ${job.slug} 截图失败: ${err instanceof Error ? err.message : err}`)
  } finally {
    queuedSlugs.delete(job.slug)
    // 队列清空后关闭 Chromium，避免小内存服务器上长期常驻
    await closeBrowserIfIdle()
  }
}

/** 异步串行刷新站点缩略图；同一 slug 在队列中只保留一个任务。 */
export function enqueueThumbnailCapture(job: CaptureJob): void {
  if (queuedSlugs.has(job.slug)) return
  queuedSlugs.add(job.slug)
  queueTail = queueTail.then(() => runCaptureJob(job))
}

/** 启动时扫描：为没有缩略图映射的站点补拍。 */
export async function scanMissingThumbnails(
  sitesDir: string,
  baseDomain: string,
  token: string,
  log: (msg: string) => void
): Promise<void> {
  try {
    const names = await fs.promises.readdir(sitesDir, { withFileTypes: true })
    const map = await readThumbnailMap(sitesDir)
    let count = 0
    for (const d of names) {
      if (!d.isDirectory() || d.name.startsWith('.')) continue
      if (map[d.name]?.url) continue
      enqueueThumbnailCapture({ sitesDir, baseDomain, slug: d.name, token, log })
      count++
    }
    if (count) log(`[pages-thumb] 启动扫描补拍 ${count} 个站点缩略图`)
  } catch (err) {
    log(`[pages-thumb] 启动扫描失败: ${err instanceof Error ? err.message : err}`)
  }
}
