'use client'

import { Award } from 'lucide-react'
import { generateVirtualEventCertificate } from '@/lib/actions/cert'
import { CertDownloadButton } from '@/components/gamification/cert-download-button'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export function VirtualCertificateButton({ eventId }: { eventId: string }) {
  return (
    <CertDownloadButton
      action={generateVirtualEventCertificate}
      input={{ eventId }}
      label="Download e-certificate"
      pendingLabel="Download e-certificate"
      icon={<Award className="size-[18px]" />}
      iconClassName="size-[18px]"
      buttonClassName={cn(buttonVariants({ variant: 'secondary', size: 'lg' }), 'w-full')}
      linkClassName="text-sm text-primary text-center underline"
      errorClassName="text-sm text-destructive text-center"
      wrapperClassName="flex flex-col gap-2"
    />
  )
}
