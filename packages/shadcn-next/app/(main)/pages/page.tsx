'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react'
import { formatDate } from '@/lib/utils'
import { useToast } from '@/components/ui/use-toast'

interface SiteInfo {
  slug: string
  url: string
  files: number
  sizeBytes: number
  mtime: number
  hasIndexHtml: boolean
  thumbnailUrl?: string
}

interface DeployLogEntry {
  ts: string
  action: 'deploy' | 'delete'
  slug: string
  files?: number
  sizeBytes?: number
  ip?: string
  via?: 'http' | 'mcp'
}

interface PaginationInfo {
  total: number
  page: number
  pageSize: number
  totalPages: number
}

interface PagesResponse {
  sites?: SiteInfo[]
  sitesPagination?: PaginationInfo
  logs?: DeployLogEntry[]
  logsPagination?: PaginationInfo
  message?: string
}

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || ''
const SITE_ROW_FALLBACK = 67
const LOG_ROW_FALLBACK = 57
const MIN_ROWS = 3
const MAX_ROWS = 100

function computeVisibleRows(
  container: HTMLElement | null,
  rowSelector: string,
  fallbackRowHeight: number
): number {
  if (!container) return 0
  const headHeight = container.querySelector('thead')?.getBoundingClientRect().height ?? 0
  const measured = container.querySelector(rowSelector)?.getBoundingClientRect().height
  const rowHeight = measured && measured > 0 ? measured : fallbackRowHeight
  const available = container.clientHeight - headHeight - 4
  if (available <= 0) return 0
  return Math.min(MAX_ROWS, Math.max(MIN_ROWS, Math.floor(available / rowHeight)))
}

const initialPagination = (pageSize: number): PaginationInfo => ({
  total: 0,
  page: 1,
  pageSize,
  totalPages: 0,
})

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function formatShortTime(input: string): string {
  const date = new Date(input)
  if (Number.isNaN(date.getTime())) return input
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function CompactPagination({
  pagination,
  onPageChange,
}: {
  pagination: PaginationInfo
  onPageChange: (page: number) => void
}) {
  const totalPages = Math.max(1, pagination.totalPages)
  return (
    <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
      <span>共 {pagination.total} 条</span>
      <div className="flex items-center gap-1">
        <Button
          variant="outline"
          size="icon"
          className="h-7 w-7"
          aria-label="上一页"
          disabled={pagination.page <= 1}
          onClick={() => onPageChange(pagination.page - 1)}
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </Button>
        <span className="min-w-14 text-center">
          {pagination.page} / {totalPages}
        </span>
        <Button
          variant="outline"
          size="icon"
          className="h-7 w-7"
          aria-label="下一页"
          disabled={pagination.page >= totalPages}
          onClick={() => onPageChange(pagination.page + 1)}
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  )
}

function SiteThumbnail({
  site,
  onPreview,
}: {
  site: SiteInfo
  onPreview: () => void
}) {
  const [imgError, setImgError] = useState(false)
  const showImage = site.thumbnailUrl && !imgError
  return (
    <button
      type="button"
      onClick={onPreview}
      className="group relative block h-[54px] w-24 overflow-hidden rounded-md border bg-muted text-left"
      title={`预览 ${site.slug}`}
    >
      {!showImage && (
        <div className="absolute inset-0 flex items-center justify-center text-[10px] text-muted-foreground">
          {site.thumbnailUrl ? '加载失败' : '生成中...'}
        </div>
      )}
      {showImage && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={site.thumbnailUrl}
          alt={`${site.slug} 缩略图`}
          loading="lazy"
          className="h-full w-full object-cover object-top"
          onError={() => setImgError(true)}
        />
      )}
      <div className="absolute inset-0 transition group-hover:ring-2 group-hover:ring-primary group-hover:ring-inset" />
    </button>
  )
}

export default function PagesAuditPage() {
  const [sites, setSites] = useState<SiteInfo[]>([])
  const [logs, setLogs] = useState<DeployLogEntry[]>([])
  const [sitesPagination, setSitesPagination] = useState<PaginationInfo>(
    initialPagination(0)
  )
  const [logsPagination, setLogsPagination] = useState<PaginationInfo>(
    initialPagination(0)
  )
  const [sitePage, setSitePage] = useState(1)
  const [logPage, setLogPage] = useState(1)
  const [sitePageSize, setSitePageSize] = useState(0)
  const [logPageSize, setLogPageSize] = useState(0)
  const sitesAreaRef = useRef<HTMLDivElement>(null)
  const logsAreaRef = useRef<HTMLDivElement>(null)
  const pageSizeRef = useRef({ site: 0, log: 0 })
  const [loading, setLoading] = useState(true)
  const [selectedSlugs, setSelectedSlugs] = useState<Set<string>>(new Set())
  const [pendingDeleteSlugs, setPendingDeleteSlugs] = useState<string[] | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [previewSite, setPreviewSite] = useState<SiteInfo | null>(null)
  const [replaceTarget, setReplaceTarget] = useState<SiteInfo | null>(null)
  const [pendingReplace, setPendingReplace] = useState<{
    site: SiteInfo
    file: File
  } | null>(null)
  const [replacing, setReplacing] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const { toast } = useToast()

  const measurePageSizes = useCallback(() => {
    const nextSite = computeVisibleRows(sitesAreaRef.current, 'tbody tr[data-site-row]', SITE_ROW_FALLBACK)
    const nextLog = computeVisibleRows(logsAreaRef.current, '[data-log-entry]', LOG_ROW_FALLBACK)
    const prev = pageSizeRef.current
    if (nextSite && nextSite !== prev.site) {
      if (prev.site) setSitePage(1)
      prev.site = nextSite
      setSitePageSize(nextSite)
    }
    if (nextLog && nextLog !== prev.log) {
      if (prev.log) setLogPage(1)
      prev.log = nextLog
      setLogPageSize(nextLog)
    }
  }, [])

  useEffect(() => {
    measurePageSizes()
    const targets = [sitesAreaRef.current, logsAreaRef.current].filter(
      (el): el is HTMLDivElement => !!el
    )
    const observer = new ResizeObserver(() => measurePageSizes())
    for (const el of targets) observer.observe(el)
    return () => observer.disconnect()
  }, [measurePageSizes])

  useEffect(() => {
    measurePageSizes()
  }, [sites.length, logs.length, measurePageSizes])

  const fetchData = useCallback(async () => {
    if (!sitePageSize || !logPageSize) return
    setLoading(true)
    try {
      const params = new URLSearchParams({
        sitePage: String(sitePage),
        sitePageSize: String(sitePageSize),
        logPage: String(logPage),
        logPageSize: String(logPageSize),
      })
      const res = await fetch(`${basePath}/api/pages?${params}`)
      const data = (await res.json().catch(() => ({}))) as PagesResponse
      if (!res.ok) throw new Error(data.message || '无法获取站点列表')

      const nextSites = data.sites || []
      const nextLogs = data.logs || []
      setSites(nextSites)
      setLogs(nextLogs)
      setSitesPagination(
        data.sitesPagination || {
          total: nextSites.length,
          page: sitePage,
          pageSize: sitePageSize,
          totalPages: 1,
        }
      )
      setLogsPagination(
        data.logsPagination || {
          total: nextLogs.length,
          page: logPage,
          pageSize: logPageSize,
          totalPages: 1,
        }
      )
    } catch (error) {
      toast({
        title: '加载失败',
        description: error instanceof Error ? error.message : '无法获取站点列表',
        variant: 'destructive',
      })
    } finally {
      setLoading(false)
    }
  }, [sitePage, logPage, sitePageSize, logPageSize, toast])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  const copyUrl = (url: string) => {
    navigator.clipboard.writeText(url)
    toast({ title: '已复制', description: url })
  }

  const currentPageSelectedCount = sites.filter((s) => selectedSlugs.has(s.slug)).length
  const allCurrentSelected = sites.length > 0 && currentPageSelectedCount === sites.length
  const someCurrentSelected = currentPageSelectedCount > 0

  const toggleSelectAll = (checked: boolean) => {
    setSelectedSlugs((prev) => {
      const next = new Set(prev)
      for (const site of sites) {
        if (checked) next.add(site.slug)
        else next.delete(site.slug)
      }
      return next
    })
  }

  const toggleSelect = (slug: string, checked: boolean) => {
    setSelectedSlugs((prev) => {
      const next = new Set(prev)
      if (checked) next.add(slug)
      else next.delete(slug)
      return next
    })
  }

  const refreshFirstPage = useCallback(async () => {
    const alreadyFirst = sitePage === 1 && logPage === 1
    if (sitePage !== 1) setSitePage(1)
    if (logPage !== 1) setLogPage(1)
    if (alreadyFirst) await fetchData()
  }, [sitePage, logPage, fetchData])

  const handleDelete = async () => {
    if (!pendingDeleteSlugs?.length) return
    setDeleting(true)
    try {
      const res = await fetch(`${basePath}/api/pages`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slugs: pendingDeleteSlugs }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || '删除失败')

      const deletedCount = Array.isArray(data.deleted)
        ? data.deleted.length
        : pendingDeleteSlugs.length
      const missingCount = Array.isArray(data.missing) ? data.missing.length : 0
      toast({
        title: `已删除 ${deletedCount} 个站点`,
        description: missingCount ? `${missingCount} 个站点本来不存在` : undefined,
      })
      setPendingDeleteSlugs(null)
      setSelectedSlugs(new Set())
      await refreshFirstPage()
    } catch (error) {
      toast({
        title: '删除失败',
        description: error instanceof Error ? error.message : '请稍后重试',
        variant: 'destructive',
      })
    } finally {
      setDeleting(false)
    }
  }

  const openReplacePicker = (site: SiteInfo) => {
    setReplaceTarget(site)
    fileInputRef.current?.click()
  }

  const handleReplaceSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    const site = replaceTarget
    setReplaceTarget(null)
    if (!file || !site) return
    if (!file.name.toLowerCase().endsWith('.zip')) {
      toast({ title: '请选择 zip 文件', variant: 'destructive' })
      return
    }
    setPendingReplace({ site, file })
  }

  const handleReplaceConfirm = async () => {
    if (!pendingReplace) return
    setReplacing(true)
    try {
      const formData = new FormData()
      formData.append('slug', pendingReplace.site.slug)
      formData.append('file', pendingReplace.file)
      const res = await fetch(`${basePath}/api/pages`, {
        method: 'POST',
        body: formData,
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || '上传替换失败')

      toast({
        title: '替换完成',
        description: `${pendingReplace.site.slug} 已使用 ${pendingReplace.file.name} 重新部署`,
      })
      setPendingReplace(null)
      if (logPage !== 1) setLogPage(1)
      else await fetchData()
    } catch (error) {
      toast({
        title: '替换失败',
        description: error instanceof Error ? error.message : '请检查 zip 内容',
        variant: 'destructive',
      })
    } finally {
      setReplacing(false)
    }
  }

  const deleteDescription = pendingDeleteSlugs?.length
    ? `将删除 ${pendingDeleteSlugs.slice(0, 6).join('、')}${
        pendingDeleteSlugs.length > 6 ? ` 等 ${pendingDeleteSlugs.length} 个站点` : ''
      } 对应的全部文件，操作不可恢复。`
    : ''

  return (
    <div className="mx-auto flex h-full max-w-[1600px] min-h-0 flex-col gap-3">
      <input
        ref={fileInputRef}
        type="file"
        accept=".zip,application/zip,application/x-zip-compressed"
        className="hidden"
        onChange={handleReplaceSelect}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Pages 站点</h1>
          <p className="text-sm text-muted-foreground">
            已部署的静态站点（*.pages.delldiagi.top），共 {sitesPagination.total} 个
          </p>
        </div>
        <div className="flex items-center gap-2">
          {selectedSlugs.size > 0 && (
            <Badge variant="secondary">已选 {selectedSlugs.size} 个</Badge>
          )}
          <Button
            variant="destructive"
            size="sm"
            disabled={selectedSlugs.size === 0 || deleting}
            onClick={() => setPendingDeleteSlugs(Array.from(selectedSlugs))}
          >
            <Trash2 className="mr-1 h-4 w-4" />
            批量删除
          </Button>
          <Button variant="outline" size="sm" onClick={fetchData} disabled={loading}>
            <RefreshCw className={`mr-1 h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </Button>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_420px]">
        <Card className="flex min-h-[420px] xl:min-h-0 flex-col overflow-hidden">
          <div className="flex items-center justify-between border-b px-3 py-2">
            <span className="text-sm font-medium">站点列表</span>
            <span className="text-xs text-muted-foreground">
              每页 {sitePageSize || '-'} 个（按屏幕高度自适应）
            </span>
          </div>
          <CardContent className="flex min-h-0 flex-1 flex-col p-0">
            <div ref={sitesAreaRef} className="min-h-0 flex-1 overflow-auto">
              <Table className="table-fixed">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-9 px-3">
                      <Checkbox
                        aria-label="选择当前页"
                        checked={
                          allCurrentSelected
                            ? true
                            : someCurrentSelected
                              ? 'indeterminate'
                              : false
                        }
                        onCheckedChange={(checked) => toggleSelectAll(checked === true)}
                      />
                    </TableHead>
                    <TableHead className="w-[108px]">缩略图</TableHead>
                    <TableHead>站点 / URL</TableHead>
                    <TableHead className="w-14 text-right">文件</TableHead>
                    <TableHead className="w-20 text-right">大小</TableHead>
                    <TableHead className="w-[104px]">更新时间</TableHead>
                    <TableHead className="w-[132px] text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {sites.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={7} className="h-32 text-center text-muted-foreground">
                        {loading ? '加载中...' : '暂无站点'}
                      </TableCell>
                    </TableRow>
                  )}
                  {sites.map((site) => (
                    <TableRow key={site.slug} data-site-row data-state={selectedSlugs.has(site.slug) ? 'selected' : undefined}>
                      <TableCell className="px-3 py-1.5">
                        <Checkbox
                          aria-label={`选择 ${site.slug}`}
                          checked={selectedSlugs.has(site.slug)}
                          onCheckedChange={(checked) => toggleSelect(site.slug, checked === true)}
                        />
                      </TableCell>
                      <TableCell className="py-1.5">
                        <SiteThumbnail site={site} onPreview={() => setPreviewSite(site)} />
                      </TableCell>
                      <TableCell className="py-1.5">
                        <div className="flex min-w-0 flex-col gap-1">
                          <div className="flex items-center gap-2">
                            <span className="min-w-0 truncate font-mono font-medium" title={site.slug}>{site.slug}</span>
                            {site.hasIndexHtml ? (
                              <Badge variant="secondary" className="h-5 shrink-0 text-xs">有首页</Badge>
                            ) : (
                              <Badge variant="outline" className="h-5 shrink-0 text-xs">无 index.html</Badge>
                            )}
                          </div>
                          <div className="flex items-center gap-1">
                            <a
                              href={site.url}
                              target="_blank"
                              rel="noreferrer"
                              className="min-w-0 max-w-[340px] truncate font-mono text-xs text-blue-600 hover:underline"
                            >
                              {site.url}
                            </a>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-5 w-5"
                              onClick={() => copyUrl(site.url)}
                            >
                              <Copy className="h-3 w-3" />
                            </Button>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="py-1.5 text-right">{site.files}</TableCell>
                      <TableCell className="py-1.5 text-right">{formatSize(site.sizeBytes)}</TableCell>
                      <TableCell className="py-1.5 text-xs" title={formatDate(new Date(site.mtime).toISOString())}>
                        {formatShortTime(new Date(site.mtime).toISOString())}
                      </TableCell>
                      <TableCell className="py-1.5 text-right">
                        <div className="flex items-center justify-end gap-0.5">
                          <Button variant="ghost" size="icon" className="h-8 w-8" title="打开站点" asChild>
                            <a href={site.url} target="_blank" rel="noreferrer">
                              <ExternalLink className="h-4 w-4" />
                            </a>
                          </Button>
                          <Button variant="ghost" size="icon" className="h-8 w-8" title="下载当前站点 zip" asChild>
                            <a href={`${basePath}/api/pages/${encodeURIComponent(site.slug)}/download`} download>
                              <Download className="h-4 w-4" />
                            </a>
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            title="上传 zip 替换"
                            disabled={replacing}
                            onClick={() => openReplacePicker(site)}
                          >
                            <Upload className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-destructive"
                            title="删除站点"
                            onClick={() => setPendingDeleteSlugs([site.slug])}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <div className="border-t px-3 py-2">
              <CompactPagination pagination={sitesPagination} onPageChange={setSitePage} />
            </div>
          </CardContent>
        </Card>

        <Card className="flex min-h-[360px] xl:min-h-0 flex-col overflow-hidden">
          <CardHeader className="border-b px-3 py-2">
            <CardTitle className="text-sm">部署审计</CardTitle>
            <CardDescription className="text-xs">
              zip 大小为上传时记录；历史 zip 未保存，下载得到的是当前目录重新打包内容
            </CardDescription>
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col p-0">
            <div ref={logsAreaRef} className="min-h-0 flex-1 overflow-auto">
              {logs.length === 0 && (
                <div className="flex h-32 items-center justify-center text-sm text-muted-foreground">
                  {loading ? '加载中...' : '暂无记录'}
                </div>
              )}
              {logs.map((log, i) => (
                <div key={`${log.ts}-${i}`} data-log-entry className="border-b px-3 py-2 text-sm last:border-b-0">
                  <div className="flex items-center gap-2">
                    {log.action === 'deploy' ? (
                      <Badge variant="secondary" className="h-5 text-xs">部署</Badge>
                    ) : (
                      <Badge variant="destructive" className="h-5 text-xs">删除</Badge>
                    )}
                    <span className="min-w-0 flex-1 truncate font-mono font-medium">{log.slug}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {formatShortTime(log.ts)}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                    <span>{log.files ?? '-'} 文件</span>
                    <span>zip {log.sizeBytes != null ? formatSize(log.sizeBytes) : '-'}</span>
                    <span>{log.via || '-'}</span>
                    <span className="font-mono">{log.ip || '-'}</span>
                  </div>
                </div>
              ))}
            </div>
            <div className="border-t px-3 py-2">
              <CompactPagination pagination={logsPagination} onPageChange={setLogPage} />
            </div>
          </CardContent>
        </Card>
      </div>

      <Dialog open={!!previewSite} onOpenChange={(open) => !open && setPreviewSite(null)}>
        <DialogContent className="flex h-[82vh] max-w-6xl flex-col gap-0 overflow-hidden p-0">
          <DialogHeader className="flex-row items-center justify-between border-b px-4 py-3">
            <div className="min-w-0">
              <DialogTitle className="truncate">{previewSite?.slug}</DialogTitle>
              <DialogDescription className="truncate">{previewSite?.url}</DialogDescription>
            </div>
            {previewSite && (
              <Button variant="outline" size="sm" asChild>
                <a href={previewSite.url} target="_blank" rel="noreferrer">
                  <ExternalLink className="mr-1 h-4 w-4" />
                  新窗口打开
                </a>
              </Button>
            )}
          </DialogHeader>
          {previewSite && (
            <iframe
              src={previewSite.url}
              title={`${previewSite.slug} 页面预览`}
              sandbox="allow-scripts allow-same-origin"
              className="min-h-0 flex-1 border-0 bg-background"
            />
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={!!pendingDeleteSlugs}
        onOpenChange={(open) => !open && !deleting && setPendingDeleteSlugs(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pendingDeleteSlugs?.length === 1
                ? `删除站点 ${pendingDeleteSlugs[0]}？`
                : `批量删除 ${pendingDeleteSlugs?.length || 0} 个站点？`}
            </AlertDialogTitle>
            <AlertDialogDescription>{deleteDescription}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              onClick={(event) => {
                event.preventDefault()
                handleDelete()
              }}
            >
              {deleting ? '删除中...' : '确认删除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={!!pendingReplace}
        onOpenChange={(open) => !open && !replacing && setPendingReplace(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>替换站点 {pendingReplace?.site.slug}？</AlertDialogTitle>
            <AlertDialogDescription>
              将使用 {pendingReplace?.file.name}（
              {pendingReplace ? formatSize(pendingReplace.file.size) : '-'}）覆盖当前站点文件，操作不可恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={replacing}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={replacing}
              onClick={(event) => {
                event.preventDefault()
                handleReplaceConfirm()
              }}
            >
              {replacing ? '上传中...' : '确认替换'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
