import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel } from '@/components/ui/dialog-parts'

export type CloudSyncConfirmRequest = {
  readonly title: string
  readonly description: string
  readonly confirmLabel: string
  readonly destructive?: boolean
  readonly onConfirm: () => void
}

/** One blocking yes/no for an action that changes files or keys; null renders it closed. */
export function CloudSyncConfirmDialog({
  request,
  onClose
}: {
  request: CloudSyncConfirmRequest | null
  onClose: () => void
}): React.JSX.Element {
  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="compact" initialFocus="cancel">
        <DialogHeader>
          <DialogTitle>{request?.title}</DialogTitle>
          <DialogDescription>{request?.description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogCancel />
          <Button
            size="sm"
            variant={request?.destructive ? 'destructive' : 'default'}
            onClick={() => {
              request?.onConfirm()
              onClose()
            }}
          >
            {request?.confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
