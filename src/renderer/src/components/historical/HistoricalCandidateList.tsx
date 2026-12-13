import { ClipboardPaste, FileUp, Inbox } from 'lucide-react'
import type { HistoricalCandidateSummary } from '@shared/historical'
import { Badge, Button, Skeleton } from '@/components/ui/primitives'
import { cn, formatDate } from '@/lib/utils'
import { useI18n } from '@/i18n'
import { IDENTITY_KEY, IDENTITY_TONE } from './historical-labels'

/** 候选列表：骨架加载、明确空态、键盘可见的选中行 */
export function HistoricalCandidateList({
  items,
  selectedId,
  loading,
  onSelect,
  onImport,
  onPaste
}: {
  items: HistoricalCandidateSummary[]
  selectedId: string | null
  loading: boolean
  onSelect: (id: string) => void
  onImport?: () => void
  onPaste?: () => void
}) {
  const { t } = useI18n()

  if (loading) {
    return (
      <div
        className="space-y-1.5 rounded-xl border border-app p-1.5"
        aria-busy="true"
        aria-label={t('historical.candidates.loading')}
      >
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
    )
  }

  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-app px-4 py-8 text-center">
        <Inbox className="mb-2 h-6 w-6 text-subtle" />
        <p className="max-w-xs text-sm text-subtle">{t('historical.candidates.empty')}</p>
        {(onImport || onPaste) && (
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            {onImport && (
              <Button variant="outline" size="sm" onClick={onImport}>
                <FileUp className="h-4 w-4" /> {t('historical.candidates.emptyImport')}
              </Button>
            )}
            {onPaste && (
              <Button variant="ghost" size="sm" onClick={onPaste}>
                <ClipboardPaste className="h-4 w-4" /> {t('historical.candidates.emptyPaste')}
              </Button>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="max-h-[32rem] divide-y divide-[var(--c-border)] overflow-y-auto rounded-xl border border-app">
      {items.map((c) => {
        const selected = selectedId === c.id
        return (
          <button
            key={c.id}
            type="button"
            aria-current={selected ? 'true' : undefined}
            onClick={() => onSelect(c.id)}
            className={cn(
              'flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-rose-400',
              selected && 'bg-rose-500/10'
            )}
          >
            <Badge tone={IDENTITY_TONE[c.identityStatus]} className="shrink-0">
              {t(IDENTITY_KEY[c.identityStatus])}
            </Badge>
            <div className="min-w-0 flex-1">
              <div className="truncate font-mono text-sm font-medium text-app">
                {c.shortcode ?? c.canonicalPostUrl ?? c.id}
              </div>
              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-subtle">
                <span>
                  {c.publishedAt
                    ? formatDate(c.publishedAt)
                    : t('historical.candidates.publishedUnknown')}
                </span>
                <span>{t('historical.candidates.evidenceCount', { n: c.evidenceCount })}</span>
                <span>{t('historical.candidates.assetCount', { n: c.assetCount })}</span>
                {c.downloadableAssetCount > 0 && (
                  <span className="font-medium text-emerald-700 dark:text-emerald-300">
                    {t('historical.candidates.downloadable', { n: c.downloadableAssetCount })}
                  </span>
                )}
              </div>
            </div>
          </button>
        )
      })}
    </div>
  )
}
