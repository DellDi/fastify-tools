import { Type } from '@sinclair/typebox'

const pagination = Type.Object({
  total: Type.Number({ description: '总条数。' }),
  page: Type.Number({ description: '当前页码，从 1 开始。' }),
  pageSize: Type.Number({ description: '每页条数。' }),
  totalPages: Type.Number({ description: '总页数。' }),
})

export const pagesDeploy = {
  description:
    '部署静态站点。上传 zip 包解压到 pages 站点目录，返回 https://<slug>.<PAGES_BASE_DOMAIN> 访问地址。可传 slug 字段指定子域名（重复部署会覆盖同名站点），否则随机生成。',
  tags: ['pages'],
  consumes: ['multipart/form-data'],
  response: {
    200: Type.Object({
      slug: Type.String({ description: '站点 slug，即子域名前缀。' }),
      url: Type.String({ description: '站点访问地址。' }),
      files: Type.Number({ description: '解压写入的文件数。' }),
      hasIndexHtml: Type.Boolean({
        description: '根目录是否包含 index.html；为 false 时访问 URL 会 404。',
      }),
    }),
    400: Type.Object({
      error: Type.String({
        description: '部署失败原因，例如未上传文件、zip 无法解析或包含非法路径。',
      }),
    }),
    413: Type.Object({
      error: Type.String({ description: 'zip 或解压后体积超限。' }),
    }),
  },
}

export const pagesList = {
  description: '分页列出已部署站点及部署/删除审计日志。',
  tags: ['pages'],
  querystring: Type.Object({
    sitePage: Type.Optional(Type.Number({ minimum: 1, default: 1 })),
    sitePageSize: Type.Optional(Type.Number({ minimum: 1, maximum: 100, default: 8 })),
    logPage: Type.Optional(Type.Number({ minimum: 1, default: 1 })),
    logPageSize: Type.Optional(Type.Number({ minimum: 1, maximum: 100, default: 8 })),
  }),
  response: {
    200: Type.Object({
      sites: Type.Array(
        Type.Object({
          slug: Type.String(),
          url: Type.String(),
          files: Type.Number(),
          sizeBytes: Type.Number(),
          mtime: Type.Number({ description: '站点最后更新时间，毫秒时间戳。' }),
          hasIndexHtml: Type.Boolean(),
          thumbnailUrl: Type.Optional(
            Type.String({ description: '缩略图 OSS 地址；未生成时缺省。' })
          ),
        })
      ),
      sitesPagination: pagination,
      logs: Type.Array(
        Type.Object({
          ts: Type.String(),
          action: Type.String({ description: 'deploy | delete' }),
          slug: Type.String(),
          files: Type.Optional(Type.Number()),
          sizeBytes: Type.Optional(Type.Number()),
          ip: Type.Optional(Type.String()),
          via: Type.Optional(Type.String({ description: 'http | mcp' })),
        })
      ),
      logsPagination: pagination,
    }),
  },
}

export const pagesDelete = {
  description: '按 slug 删除站点目录。',
  tags: ['pages'],
  response: {
    200: Type.Object({
      deleted: Type.Boolean(),
      slug: Type.String(),
    }),
    400: Type.Object({ error: Type.String() }),
    404: Type.Object({ error: Type.String() }),
  },
}

export const pagesBatchDelete = {
  description: '批量删除站点目录。单个站点不存在不会中断其他站点删除。',
  tags: ['pages'],
  body: Type.Object({
    slugs: Type.Array(Type.String(), { minItems: 1, maxItems: 100 }),
  }),
  response: {
    200: Type.Object({
      deleted: Type.Array(Type.String()),
      missing: Type.Array(Type.String()),
    }),
    400: Type.Object({ error: Type.String() }),
  },
}

export const pagesDownload = {
  description: '把站点当前目录内容重新打包为 zip 下载；不保存历史部署包。',
  tags: ['pages'],
  params: Type.Object({ slug: Type.String() }),
}
