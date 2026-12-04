import { NextRequest, NextResponse } from 'next/server'
import { fastifyFetch } from '@/utils/fetch/fastifyFetch'

const authHeader = () => ({
  Authorization: `Bearer ${process.env.BEARER_TOKEN}`,
})

export async function GET(req: NextRequest) {
  try {
    const data = await fastifyFetch(`/pages${req.nextUrl.search}`, {
      method: 'GET',
      headers: authHeader(),
    })
    return NextResponse.json(data, { status: 200 })
  } catch (error) {
    return NextResponse.json(
      { message: error instanceof Error ? error.message : '查询站点列表失败' },
      { status: 500 },
    )
  }
}

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData()
    const data = await fastifyFetch('/pages/deploy', {
      method: 'POST',
      headers: authHeader(),
      body: formData,
    })
    return NextResponse.json(data, { status: 200 })
  } catch (error) {
    return NextResponse.json(
      { message: error instanceof Error ? error.message : '替换站点失败' },
      { status: 500 },
    )
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}))
    const slugs = Array.isArray(body.slugs)
      ? body.slugs.filter((s: unknown): s is string => typeof s === 'string')
      : typeof body.slug === 'string'
        ? [body.slug]
        : []
    if (slugs.length === 0) {
      return NextResponse.json({ message: '缺少要删除的站点 slug' }, { status: 400 })
    }
    const data = await fastifyFetch('/pages/batch-delete', {
      method: 'POST',
      headers: authHeader(),
      body: JSON.stringify({ slugs }),
    })
    return NextResponse.json(data, { status: 200 })
  } catch (error) {
    return NextResponse.json(
      { message: error instanceof Error ? error.message : '删除站点失败' },
      { status: 500 },
    )
  }
}
