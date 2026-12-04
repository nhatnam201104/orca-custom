import { useState } from 'react'
import { LogIn, LogOut, Save, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import type { CloudSyncStatusSnapshot } from '../../../../../shared/cloud-sync/cloud-sync-ipc-types'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import type { CloudSyncController } from './use-cloud-sync-controller'

function Field({
  id,
  label,
  children
}: {
  id: string
  label: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  )
}

function KeychainWarning({
  status
}: {
  status: CloudSyncStatusSnapshot
}): React.JSX.Element | null {
  const t = useTranslate()
  if (status.vault.writeRefusal === null) {
    return null
  }
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-md border border-status-warning-border bg-status-warning-background px-3 py-2 text-sm text-status-warning-foreground"
    >
      <TriangleAlert className="mt-0.5 size-4 shrink-0" />
      <p>
        {t(
          'settings.cloudSync.account.keychainUnavailable',
          'The OS keychain is unavailable ({{reason}}), so Cloud Sync cannot store a sign-in or recovery key. Unlock gnome-keyring or KWallet (Linux) or the login keychain (macOS), then restart Orca.',
          { reason: status.vault.writeRefusal }
        )}
      </p>
    </div>
  )
}

/** The Supabase project and sign-in; the password lives in this form only until it is sent. */
export function CloudSyncAccountSection({
  controller,
  status
}: {
  controller: CloudSyncController
  status: CloudSyncStatusSnapshot
}): React.JSX.Element {
  const t = useTranslate()
  const [supabaseUrl, setSupabaseUrl] = useState(status.config.supabaseUrl)
  const [publishableKey, setPublishableKey] = useState(status.config.publishableKey)
  const [email, setEmail] = useState(status.config.email)
  const [password, setPassword] = useState('')
  const disabled = controller.busy !== null
  const connection = { supabaseUrl, publishableKey }

  const signIn = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const sent = password
    // Gone from React state before the request leaves; main never echoes it back.
    setPassword('')
    void controller.updateStatus('signIn', (api) =>
      api.signIn({ ...connection, email, password: sent })
    )
  }

  return (
    <SettingsGroup
      id="cloud-sync-account"
      title={t('settings.cloudSync.account.title', 'Supabase account')}
      description={t(
        'settings.cloudSync.account.description',
        'Your own Supabase project stores the encrypted files. The sign-in is kept in the OS keychain; the password is never saved.'
      )}
      bodyClassName="space-y-4 py-4"
    >
      <KeychainWarning status={status} />
      <form className="space-y-4" onSubmit={signIn}>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <Field id="cloud-sync-url" label={t('settings.cloudSync.account.url', 'Supabase URL')}>
            <Input
              id="cloud-sync-url"
              value={supabaseUrl}
              placeholder={t(
                'settings.cloudSync.account.urlPlaceholder',
                'https://<project>.supabase.co'
              )}
              autoComplete="url"
              spellCheck={false}
              onChange={(event) => setSupabaseUrl(event.target.value)}
            />
          </Field>
          <Field
            id="cloud-sync-publishable-key"
            label={t('settings.cloudSync.account.publishableKey', 'Publishable key')}
          >
            <Input
              id="cloud-sync-publishable-key"
              value={publishableKey}
              placeholder={t(
                'settings.cloudSync.account.publishableKeyPlaceholder',
                'sb_publishable_…'
              )}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setPublishableKey(event.target.value)}
            />
          </Field>
          <Field id="cloud-sync-email" label={t('settings.cloudSync.account.email', 'Email')}>
            <Input
              id="cloud-sync-email"
              type="email"
              value={email}
              autoComplete="username"
              onChange={(event) => setEmail(event.target.value)}
            />
          </Field>
          {status.signedIn ? null : (
            <Field
              id="cloud-sync-password"
              label={t('settings.cloudSync.account.password', 'Password')}
            >
              <Input
                id="cloud-sync-password"
                type="password"
                value={password}
                autoComplete="current-password"
                onChange={(event) => setPassword(event.target.value)}
              />
            </Field>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {status.signedIn ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={() => void controller.updateStatus('signOut', (api) => api.signOut())}
            >
              <LogOut />
              {t('settings.cloudSync.account.signOut', 'Sign out')}
            </Button>
          ) : (
            <Button type="submit" size="sm" disabled={disabled || !email || !password}>
              <LogIn />
              {t('settings.cloudSync.account.signIn', 'Sign in')}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={() =>
              void controller.updateStatus('config', (api) =>
                api.saveConfig({ ...connection, email })
              )
            }
          >
            <Save />
            {t('settings.cloudSync.account.saveConfig', 'Save settings')}
          </Button>
        </div>
      </form>
    </SettingsGroup>
  )
}
