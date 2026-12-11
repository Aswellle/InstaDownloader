import type { HistoricalCandidateSummary } from '@shared/historical'
import { Badge, Spinner } from '@/components/ui/primitives'
import { formatDate } from '@/lib/utils'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'
import { IDENTITY_KEY, IDENTITY_TONE } from './historical-labels'

export function HistoricalCandidateList({
  items,
  selectedId,
  loading,
  onSelect
}: {
  items: HistoricalCandidateSummary[]
  selectedId: string | null
  loading: boolean
  onSelect: (id: string) => void
}) {
  const { t } = useI18n()

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-sm text-subtle">
        <Spinner /> {t('historical.candidates.loading')}
      </div>
    )
  }
  if (items.length === 0) {
    return <p className="text-sm text-subtle">{t('historical.candidates.empty')}</p>
  }

  return (
    <div className="divide-y divide-[var(--c-border)] overflow-hidden rounded-lg border border-app">
      {items.map((c) => (
        <button
          key={c.id}
          onClick={() => onSelect(c.id)}
          className={cn(
            'flex w-full items-center gap-3 px-3 py-2 text-left transition-colors hover:bg-surface-hover',
            selectedId === c.id && 'bg-surface-hover'
          )}
        >
          <Badge tone={IDENTITY_TONE[c.identityStatus]}>
            {t(IDENTITY_KEY[c.identityStatus])}
          </Badge>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium text-app">
              {c.shortcode ?? c.canonicalPostUrl ?? c.id}
            </div>
            <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-subtle">
              <span>
                {c.publishedAt
                  ? formatDate(c.publishedAt)
                  : t('historical.candidates.publishedUnknown')}
              </span>
              <span>{t('historical.candidates.evidenceCount', { n: c.evidenceCount })}</span>
              <span>{t('historical.candidates.assetCount', { n: c.assetCount })}</span>
              {c.downloadableAssetCount > 0 && (
                <span className="text-emerald-600 dark:text-emerald-400">
                  {t('historical.candidates.downloadable', { n: c.downloadableAssetCount })}
                </span>
              )}
            </div>
          </div>
        </button>
      ))}
    </div>
  )
}
