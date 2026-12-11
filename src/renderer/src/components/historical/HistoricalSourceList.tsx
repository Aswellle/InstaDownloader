import type { HistoricalSearchKeyStatus, HistoricalSourceView } from '@shared/historical'
import { Badge, Button, Checkbox, Input } from '@/components/ui/primitives'
import { useI18n } from '@/i18n'
import {
  KEY_ORIGIN_KEY,
  SOURCE_NAME_KEY,
  SOURCE_NOTE_KEY,
  SOURCE_STATUS_KEY
} from './historical-labels'

/**
 * 来源列表：只允许选择已就绪的网络来源；公开目录默认待审核，
 * 不提供勾选框，避免用户误以为可以自动抓取。
 */
export function HistoricalSourceList({
  sources,
  selected,
  onToggle,
  keyStatus,
  keyInput,
  onKeyInput,
  onSaveKey,
  onClearKey,
  busy
}: {
  sources: HistoricalSourceView[]
  selected: Set<string>
  onToggle: (id: string) => void
  keyStatus: HistoricalSearchKeyStatus | null
  keyInput: string
  onKeyInput: (value: string) => void
  onSaveKey: () => void
  onClearKey: () => void
  busy: boolean
}) {
  const { t } = useI18n()

  return (
    <div className="space-y-2">
      {sources.map((source) => {
        const nameKey = SOURCE_NAME_KEY[source.id]
        const noteKey = SOURCE_NOTE_KEY[source.id]
        const selectable = source.id === 'brave-search' || source.id === 'wayback'
        const selectableNow = selectable && source.enabled && source.configured
        const statusTone =
          source.status === 'ready'
            ? 'success'
            : source.status === 'not_configured'
              ? 'waiting'
              : source.status === 'review_required'
                ? 'paused'
                : 'failed'

        return (
          <div
            key={source.id}
            className="flex items-start gap-3 rounded-lg border border-app px-3 py-2"
          >
            <div className="mt-0.5">
              {selectable ? (
                <Checkbox
                  checked={selected.has(source.id)}
                  className={selectableNow ? undefined : 'opacity-40'}
                  onChange={() => {
                    if (selectableNow) onToggle(source.id)
                  }}
                />
              ) : (
                <span className="block h-5 w-5" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium text-app">
                  {nameKey ? t(nameKey) : source.displayName}
                </span>
                <Badge tone={statusTone}>{t(SOURCE_STATUS_KEY[source.status])}</Badge>
              </div>
              {noteKey && <p className="mt-0.5 text-xs text-subtle">{t(noteKey)}</p>}

              {source.id === 'brave-search' && (
                <div className="mt-2 space-y-2">
                  {keyStatus?.configured ? (
                    <div className="flex flex-wrap items-center gap-2 text-xs text-subtle">
                      <span>
                        {t('historical.searchKeyConfigured', {
                          origin: t(KEY_ORIGIN_KEY[keyStatus.origin ?? 'session'])
                        })}
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy || keyStatus.origin === 'env'}
                        onClick={onClearKey}
                      >
                        {t('historical.searchKeyClear')}
                      </Button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <Input
                        type="password"
                        value={keyInput}
                        onChange={(e) => onKeyInput(e.target.value)}
                        placeholder={t('historical.searchKeyPlaceholder')}
                        autoComplete="off"
                        spellCheck={false}
                      />
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy || keyInput.trim().length < 8}
                        onClick={onSaveKey}
                      >
                        {t('historical.searchKeySave')}
                      </Button>
                    </div>
                  )}
                  {keyStatus?.configured &&
                    keyStatus.origin === 'session' &&
                    !keyStatus.persisted && (
                      <p className="text-xs text-amber-600 dark:text-amber-400">
                        {t('historical.searchKeySessionNote')}
                      </p>
                    )}
                </div>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
