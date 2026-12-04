import { NextRequest, NextResponse } from 'next/server'

const HOP_HEADERS = new Set(['connection', 'transfer-encoding', 'keep-alive', 'content-encoding'])

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ slug: string }> }
) {
  const { slug } = await ctx.params
  const base = process.env.SERVER_FASTIFY_API || ''

  try {
    const res = await fetch(
      `${base}/pages/${encodeURIComponent(slug)}/download`,
      {
        headers: {
          Authorization: `Bearer ${process.env.BEARER_TOKEN}`,
        },
      }
    )
    const outHeaders = new Headers()
    res.headers.forEach((v, k) => {
      if (!HOP_HEADERS.has(k.toLowerCase())) outHeaders.set(k, v)
    })
    return new NextResponse(res.body, { status: res.status, headers: outHeaders })
  } catch (error) {
    return NextResponse.json(
      { message: error instanceof Error ? error.message : '下载站点失败' },
      { status: 502 }
    )
  }
}
