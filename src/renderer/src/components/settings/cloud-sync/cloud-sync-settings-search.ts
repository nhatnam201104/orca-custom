import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { translate } from '@/i18n/i18n'
import { translateSearchKeyword } from '../search/settings-search-keywords'

export const getCloudSyncSettingsSearchEntries = createLocalizedCatalog(() => [
  {
    title: translate('settings.cloudSync.account.title', 'Supabase account'),
    description: translate(
      'settings.cloudSync.search.accountDescription',
      'Sign in to the Supabase project that stores your encrypted bots and skills.'
    ),
    keywords: [
      ...translateSearchKeyword('settings.cloudSync.keyword.cloudSync', 'cloud sync'),
      ...translateSearchKeyword('settings.cloudSync.keyword.supabase', 'supabase'),
      ...translateSearchKeyword('settings.cloudSync.keyword.signIn', 'sign in')
    ]
  },
  {
    title: translate('settings.cloudSync.key.title', 'Recovery key'),
    description: translate(
      'settings.cloudSync.search.keyDescription',
      'Generate, import or export the key that encrypts your synced files.'
    ),
    keywords: [
      ...translateSearchKeyword('settings.cloudSync.keyword.recoveryKey', 'recovery key'),
      ...translateSearchKeyword('settings.cloudSync.keyword.encryption', 'encryption')
    ]
  },
  {
    title: translate('settings.cloudSync.transfer.title', 'Back up and restore'),
    description: translate(
      'settings.cloudSync.search.transferDescription',
      'Preview and apply a backup to the server or a restore to this computer.'
    ),
    keywords: [
      ...translateSearchKeyword('settings.cloudSync.keyword.backup', 'backup'),
      ...translateSearchKeyword('settings.cloudSync.keyword.restore', 'restore'),
      ...translateSearchKeyword('settings.cloudSync.keyword.bots', 'bots'),
      ...translateSearchKeyword('settings.cloudSync.keyword.skills', 'skills')
    ]
  },
  {
    title: translate('settings.cloudSync.snapshots.title', 'Snapshots and undo'),
    description: translate(
      'settings.cloudSync.search.snapshotsDescription',
      'Undo a restore from the snapshot taken before it.'
    ),
    keywords: [...translateSearchKeyword('settings.cloudSync.keyword.undo', 'undo')]
  },
  {
    title: translate('settings.cloudSync.versions.title', 'Version history'),
    description: translate(
      'settings.cloudSync.search.versionsDescription',
      'Roll a synced file back to an earlier version.'
    ),
    keywords: [
      ...translateSearchKeyword('settings.cloudSync.keyword.history', 'history'),
      ...translateSearchKeyword('settings.cloudSync.keyword.rollback', 'rollback')
    ]
  },
  {
    title: translate('settings.cloudSync.pause.title', 'Pause sync'),
    description: translate(
      'settings.cloudSync.search.pauseDescription',
      'Block every backup and restore until you resume.'
    ),
    keywords: [...translateSearchKeyword('settings.cloudSync.keyword.pause', 'pause')]
  }
])
