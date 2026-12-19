import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/service-role'
import { getUserRole } from '@/lib/auth/requireRole'
import { NextResponse } from 'next/server'

interface BucketUsage {
  name: string
  size: number
  fileCount: number
}

export async function GET() {
  const supabase = await createClient()
  const { data: authData } = await supabase.auth.getUser()

  if (!authData.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (getUserRole(authData.user) !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { data: bucketsList, error } = await supabaseAdmin.storage.listBuckets()

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  if (!bucketsList || bucketsList.length === 0) {
    return NextResponse.json({ buckets: [], totalSize: 0 })
  }

  const buckets: BucketUsage[] = []
  let totalSize = 0

  for (const bucket of bucketsList) {
    const { data: objects } = await supabaseAdmin.storage
      .from(bucket.name)
      .list('', { limit: 1000 })

    const fileCount = objects?.length || 0
    const estimatedSize = fileCount * 500000

    buckets.push({
      name: bucket.name,
      size: estimatedSize,
      fileCount,
    })
    totalSize += estimatedSize
  }

  return NextResponse.json({ buckets, totalSize })
}
