import auth from '@fastify/auth'
import bearerAuth from '@fastify/bearer-auth'
import fastifyMultipart from '@fastify/multipart'
import { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox'
import {
  pagesDeploy,
  pagesList,
  pagesDelete,
  pagesBatchDelete,
  pagesDownload,
} from '@/schema/pages/index.js'
import {
  deploySiteZip,
  listSitesPage,
  deleteSite,
  appendDeployLog,
  readDeployLogPage,
  createSiteZipStream,
  SLUG_PATTERN,
} from '@/utils/pages.js'
import { AppError } from '@/utils/errors.js'

const MAX_ZIP_SIZE = 50 * 1024 * 1024 // zip 上传上限 50MB

const pages: FastifyPluginAsyncTypebox = async (fastify): Promise<void> => {
  const sitesDir = fastify.config.PAGES_SITES_DIR || '/srv/pages-sites'
  const baseDomain = fastify.config.PAGES_BASE_DOMAIN || 'pages.delldiagi.top'

  fastify
    .register(auth)
    .register(bearerAuth, {
      addHook: true,
      keys: new Set([fastify.config.BEARER_TOKEN]),
    })

  fastify.register(fastifyMultipart, {
    limits: {
      files: 1,
      fileSize: MAX_ZIP_SIZE,
    },
  })

  // 站点列表 + 审计日志（分页）
  fastify.get('', {
    schema: pagesList,
    preHandler: fastify.verifyBearerAuth,
    handler: async (req) => {
      const {
        sitePage = 1,
        sitePageSize = 8,
        logPage = 1,
        logPageSize = 8,
      } = req.query as {
        sitePage?: number
        sitePageSize?: number
        logPage?: number
        logPageSize?: number
      }
      const [siteResult, logResult] = await Promise.all([
        listSitesPage(sitesDir, sitePage, sitePageSize),
        readDeployLogPage(sitesDir, logPage, logPageSize),
      ])
      return {
        sites: siteResult.items.map((s) => ({
          ...s,
          url: `https://${s.slug}.${baseDomain}`,
        })),
        sitesPagination: {
          total: siteResult.total,
          page: siteResult.page,
          pageSize: siteResult.pageSize,
          totalPages: Math.ceil(siteResult.total / siteResult.pageSize),
        },
        logs: logResult.items,
        logsPagination: {
          total: logResult.total,
          page: logResult.page,
          pageSize: logResult.pageSize,
          totalPages: Math.ceil(logResult.total / logResult.pageSize),
        },
      }
    },
  })

  fastify.post('/deploy', {
    schema: pagesDeploy,
    preHandler: fastify.verifyBearerAuth,
    handler: async (req, reply) => {
      const data = await req.file()
      if (!data) {
        return reply.code(400).send({ error: 'No file uploaded' })
      }

      const buf = await data.toBuffer()
      if (data.file.truncated) {
        return reply.code(413).send({ error: 'zip 超出 50MB 上限' })
      }

      // slug：表单字段指定则覆盖同名站点，否则随机生成
      const slugField = data.fields.slug
      const slugPart = Array.isArray(slugField) ? slugField[0] : slugField
      const slugValue = (slugPart as { value?: unknown } | undefined)?.value
      const slug = typeof slugValue === 'string' ? slugValue : undefined

      try {
        const result = await deploySiteZip(buf, sitesDir, slug)
        await appendDeployLog(sitesDir, {
          action: 'deploy',
          slug: result.slug,
          files: result.files,
          sizeBytes: buf.length,
          ip: req.ip,
          via: 'http',
        })
        return {
          ...result,
          url: `https://${result.slug}.${baseDomain}`,
        }
      } catch (err) {
        if (err instanceof AppError) {
          return reply.code(err.statusCode).send({ error: err.message })
        }
        throw err
      }
    },
  })

  // 批量删除站点
  fastify.post('/batch-delete', {
    schema: pagesBatchDelete,
    preHandler: fastify.verifyBearerAuth,
    handler: async (req, reply) => {
      const { slugs } = req.body as { slugs: string[] }
      const uniqueSlugs = Array.from(new Set(slugs))
      const invalid = uniqueSlugs.find((slug) => !SLUG_PATTERN.test(slug))
      if (invalid) {
        return reply.code(400).send({ error: `slug 非法: ${invalid}` })
      }

      const deleted: string[] = []
      const missing: string[] = []
      for (const slug of uniqueSlugs) {
        if (await deleteSite(sitesDir, slug)) {
          deleted.push(slug)
          await appendDeployLog(sitesDir, {
            action: 'delete',
            slug,
            ip: req.ip,
            via: 'http',
          })
        } else {
          missing.push(slug)
        }
      }
      return { deleted, missing }
    },
  })

  // 下载站点当前内容（重新打包，不保存历史部署包）
  fastify.get('/:slug/download', {
    schema: pagesDownload,
    preHandler: fastify.verifyBearerAuth,
    handler: async (req, reply) => {
      const { slug } = req.params as { slug: string }
      try {
        const zipStream = await createSiteZipStream(sitesDir, slug)
        if (!zipStream) {
          return reply.code(404).send({ error: `站点不存在: ${slug}` })
        }
        return reply
          .header('Content-Type', 'application/zip')
          .header('Content-Disposition', `attachment; filename="${slug}.zip"`)
          .send(zipStream)
      } catch (err) {
        if (err instanceof AppError) {
          return reply.code(err.statusCode).send({ error: err.message })
        }
        throw err
      }
    },
  })

  // 删除站点
  fastify.delete('/:slug', {
    schema: pagesDelete,
    preHandler: fastify.verifyBearerAuth,
    handler: async (req, reply) => {
      const { slug } = req.params as { slug: string }
      try {
        const deleted = await deleteSite(sitesDir, slug)
        if (!deleted) {
          return reply.code(404).send({ error: `站点不存在: ${slug}` })
        }
        await appendDeployLog(sitesDir, {
          action: 'delete',
          slug,
          ip: req.ip,
          via: 'http',
        })
        return { deleted: true, slug }
      } catch (err) {
        if (err instanceof AppError) {
          return reply.code(err.statusCode).send({ error: err.message })
        }
        throw err
      }
    },
  })
}

export default pages
