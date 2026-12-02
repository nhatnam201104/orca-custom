import { useCallback, useId, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import type { OrchestrationGraphNode } from '../../../../../shared/bots/orchestration-graph-model'
import {
  formatOrchestrationKindLabel,
  formatOrchestrationNodeDisplayTitle,
  formatOrchestrationStatusLabel
} from './orchestration-canvas-presentation'
import {
  isDispatchNode,
  type OrchestrationDrawerActions,
  type OrchestrationNodeDrawerModel
} from './orchestration-node-drawer-model'
import { OrchestrationNodeDrawerBody } from './OrchestrationNodeDrawerSections'

export type OrchestrationNodeDrawerProps = {
  model: OrchestrationNodeDrawerModel
  now: number
  stopping?: boolean
  onAnswer?: () => void
  onOpenTerminal?: () => void
  onMessage?: () => void
  onStop?: () => void
  onClose?: () => void
  onReturnFocus?: () => void
}

function DrawerStopConfirmPrompt({
  confirmTextId,
  title,
  promptRef,
  t
}: {
  confirmTextId: string
  title: string
  promptRef: (element: HTMLDivElement | null) => void
  t: Translate
}): React.JSX.Element {
  return (
    <div ref={promptRef} className="mb-1 w-full">
      <p id={confirmTextId} className="text-xs font-medium">
        {t('bots.orchestration.drawer.stopConfirm', 'Stop {{name}}?', { name: title })}
      </p>
      <p className="text-2xs text-muted-foreground">
        {t(
          'bots.orchestration.drawer.stopConfirmDetail',
          'Orca will ask its host to stop this worker where it is.'
        )}
      </p>
    </div>
  )
}

type DrawerActionHandlers = {
  onAnswer?: () => void
  onOpenTerminal?: () => void
  onMessage?: () => void
}

function DrawerPrimaryActions({
  actions,
  handlers,
  t
}: {
  actions: OrchestrationDrawerActions
  handlers: DrawerActionHandlers
  t: Translate
}): React.JSX.Element {
  return (
    <>
      {actions.answer ? (
        <Button variant="default" size="sm" onClick={handlers.onAnswer}>
          {t('bots.orchestration.drawer.answer', 'Answer…')}
        </Button>
      ) : null}
      {actions.open ? (
        <Button variant="outline" size="sm" onClick={handlers.onOpenTerminal}>
          {t('bots.orchestration.drawer.openTerminal', 'Open terminal')}
        </Button>
      ) : null}
      {actions.message ? (
        <Button variant="outline" size="sm" onClick={handlers.onMessage}>
          {t('bots.orchestration.drawer.message', 'Message worker')}
        </Button>
      ) : null}
    </>
  )
}

type StopConfirmControls = {
  confirming: boolean
  stopButtonRef: React.RefObject<HTMLButtonElement | null>
  confirmPromptRef: (element: HTMLDivElement | null) => void
  startConfirm: () => void
  cancelConfirm: () => void
  confirmStop: () => void
}

function restoreFocusIfLost(onReturnFocus?: () => void): void {
  queueMicrotask(() => {
    const active = document.activeElement
    if (!active || active === document.body) {
      onReturnFocus?.()
    }
  })
}

function useStopConfirmControls(
  nodeId: string,
  canConfirm: boolean,
  onStop?: () => void,
  onReturnFocus?: () => void
): StopConfirmControls {
  const [stopStepFor, setStopStepFor] = useState<string | null>(null)
  const stopButtonRef = useRef<HTMLButtonElement | null>(null)
  const handledConfirmExitRef = useRef(false)
  if (stopStepFor !== null && stopStepFor !== nodeId) {
    setStopStepFor(null)
  }
  const cancelConfirm = (): void => {
    handledConfirmExitRef.current = true
    setStopStepFor(null)
    stopButtonRef.current?.focus()
  }
  const confirmStop = (): void => {
    handledConfirmExitRef.current = true
    setStopStepFor(null)
    onStop?.()
    onReturnFocus?.()
  }
  const confirmPromptRef = useCallback(
    (element: HTMLDivElement | null): void => {
      if (element !== null) {
        handledConfirmExitRef.current = false
      } else if (!handledConfirmExitRef.current) {
        restoreFocusIfLost(onReturnFocus)
      }
    },
    [onReturnFocus]
  )
  return {
    confirming: canConfirm && stopStepFor === nodeId,
    stopButtonRef,
    confirmPromptRef,
    startConfirm: () => setStopStepFor(nodeId),
    cancelConfirm,
    confirmStop
  }
}

type DrawerActionsBarProps = {
  title: string
  actions: OrchestrationDrawerActions
  stopping: boolean
  stopControls: StopConfirmControls
  handlers: DrawerActionHandlers
  t: Translate
}

function DrawerActionsBar({
  title,
  actions,
  stopping,
  stopControls,
  handlers,
  t
}: DrawerActionsBarProps): React.JSX.Element {
  const confirmTextId = useId()
  const { confirming, stopButtonRef, confirmPromptRef, startConfirm, cancelConfirm, confirmStop } =
    stopControls
  return (
    <div
      className="flex flex-wrap items-center gap-1.5"
      role={confirming ? 'group' : undefined}
      aria-describedby={confirming ? confirmTextId : undefined}
    >
      {confirming ? (
        <DrawerStopConfirmPrompt
          key="confirm"
          confirmTextId={confirmTextId}
          title={title}
          promptRef={confirmPromptRef}
          t={t}
        />
      ) : null}
      {confirming ? (
        <Button key="cancel" variant="ghost" size="sm" onClick={cancelConfirm}>
          {t('bots.orchestration.drawer.cancel', 'Cancel')}
        </Button>
      ) : (
        <DrawerPrimaryActions key="actions" actions={actions} handlers={handlers} t={t} />
      )}
      {actions.stop ? (
        <Button
          key="stop"
          ref={stopButtonRef}
          variant={confirming ? 'destructive' : 'ghost-destructive'}
          size="sm"
          disabled={stopping}
          onClick={confirming ? confirmStop : startConfirm}
        >
          {t('bots.orchestration.drawer.stop', 'Stop')}
        </Button>
      ) : null}
    </div>
  )
}

function DrawerHeader({
  node,
  title,
  titleId,
  onClose,
  t
}: {
  node: OrchestrationGraphNode
  title: string
  titleId: string
  onClose?: () => void
  t: Translate
}): React.JSX.Element {
  const status =
    node.kind === 'chat' && node.aggregates.gate
      ? t('bots.orchestration.phaseGateNote', 'waiting for your approval')
      : formatOrchestrationStatusLabel(node.status, t)
  return (
    <>
      {onClose ? (
        <Button
          variant="ghost"
          size="icon-xs"
          className="absolute top-2 right-2"
          aria-label={t('bots.orchestration.drawer.close', 'Close')}
          onClick={onClose}
        >
          <X />
        </Button>
      ) : null}
      <h3 id={titleId} className="pr-6 text-sm leading-snug font-semibold break-words">
        {title}
      </h3>
      <div className="mb-3 text-2xs text-muted-foreground">
        {[formatOrchestrationKindLabel(node.kind, t), node.status !== 'idle' ? status : null]
          .filter(Boolean)
          .join(' · ')}
      </div>
    </>
  )
}

function handleDrawerKeyDown(
  event: React.KeyboardEvent<HTMLElement>,
  stopControls: StopConfirmControls,
  onClose?: () => void
): void {
  if (event.key !== 'Escape') {
    return
  }
  event.preventDefault()
  event.stopPropagation()
  if (stopControls.confirming) {
    stopControls.cancelConfirm()
  } else {
    onClose?.()
  }
}

export function OrchestrationNodeDrawer(props: OrchestrationNodeDrawerProps): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const titleId = useId()
  const { node, actions } = props.model
  const dispatch = isDispatchNode(node)
  const title = formatOrchestrationNodeDisplayTitle(node, t)
  const stopControls = useStopConfirmControls(
    node.id,
    dispatch && actions.stop,
    props.onStop,
    props.onReturnFocus
  )
  const showsActions =
    dispatch && (actions.answer || actions.open || actions.message || actions.stop)

  return (
    <aside
      tabIndex={-1}
      className="orchestration-drawer scrollbar-sleek relative h-full overflow-y-auto border-l border-border bg-popover p-3.5 text-popover-foreground outline-none"
      aria-labelledby={titleId}
      onKeyDown={(event) => handleDrawerKeyDown(event, stopControls, props.onClose)}
    >
      <DrawerHeader node={node} title={title} titleId={titleId} onClose={props.onClose} t={t} />
      <OrchestrationNodeDrawerBody
        model={props.model}
        now={props.now}
        intlLocale={intlLocale}
        t={t}
      />
      {showsActions ? (
        <DrawerActionsBar
          title={title}
          actions={actions}
          stopping={props.stopping ?? false}
          stopControls={stopControls}
          handlers={{
            onAnswer: props.onAnswer,
            onOpenTerminal: props.onOpenTerminal,
            onMessage: props.onMessage
          }}
          t={t}
        />
      ) : null}
    </aside>
  )
}
