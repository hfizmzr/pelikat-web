import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { REPC_METHOD_LABEL, type RepcMethod } from '@/lib/repc'
import { ProofViewerDialog } from '@/components/repc/proof-viewer-dialog'

export type CollectionLogRow = {
  id: string
  bib_number: string | null
  runner_name: string | null
  collected_at: string | null
  collection_method: RepcMethod
  collector_name: string | null
  collector_bib_number: string | null
  representative_name: string | null
  representative_phone: string | null
  proof_purged_at: string | null
  staff_label: string | null
  staff_email: string | null
  collected_by: string | null
}

/** Columns organizers may read (099 column grants: never the encrypted IC). */
export const COLLECTION_LOG_COLUMNS =
  'id, bib_number, runner_name, collected_at, collection_method, collector_name, collector_bib_number, representative_name, representative_phone, proof_purged_at, staff_label, staff_email, collected_by'

function when(iso: string | null) {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('en-MY', { timeZone: 'Asia/Kuala_Lumpur', dateStyle: 'medium', timeStyle: 'short' })
}

export function CollectionLog({ rows }: { rows: CollectionLogRow[] }) {
  if (rows.length === 0) {
    return <p className="py-4 text-center text-sm text-muted-foreground">No race kits collected yet.</p>
  }
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Runner</TableHead>
            <TableHead>Collected by</TableHead>
            <TableHead>Staff</TableHead>
            <TableHead>Time</TableHead>
            <TableHead className="text-right">Proof</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id}>
              <TableCell>
                <p className="font-medium">{row.runner_name ?? 'Unknown'}</p>
                <p className="text-xs text-muted-foreground">BIB #{row.bib_number ?? '—'}</p>
              </TableCell>
              <TableCell>
                <Badge variant={row.collection_method === 'self' ? 'secondary' : 'outline'}>
                  {REPC_METHOD_LABEL[row.collection_method] ?? row.collection_method}
                </Badge>
                {row.collection_method === 'proxy_consent' && row.collector_name && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {row.collector_name}
                    {row.collector_bib_number ? ` (BIB ${row.collector_bib_number})` : ''}
                  </p>
                )}
                {row.collection_method === 'proxy_qr_proof' && row.representative_name && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {row.representative_name}
                    {row.representative_phone ? ` · ${row.representative_phone}` : ''}
                  </p>
                )}
              </TableCell>
              <TableCell className="text-sm">{row.staff_label ?? row.staff_email ?? row.collected_by ?? '—'}</TableCell>
              <TableCell className="whitespace-nowrap text-sm">{when(row.collected_at)}</TableCell>
              <TableCell className="text-right">
                {row.collection_method !== 'proxy_qr_proof' ? (
                  <span className="text-xs text-muted-foreground">—</span>
                ) : row.proof_purged_at ? (
                  <span className="text-xs text-muted-foreground">Proof deleted (PDPA, 30 days after event)</span>
                ) : (
                  <ProofViewerDialog
                    collectionId={row.id}
                    representativeName={row.representative_name ?? 'Representative'}
                    runnerName={row.runner_name ?? 'the runner'}
                  />
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
