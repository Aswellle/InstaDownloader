import { useState } from 'react'
import { Archive, Check, FolderOpen, Info, KeyRound, Search, ShieldCheck } from 'lucide-react'
import type { HistoricalSearchKeyStatus, HistoricalSourceView } from '@shared/historical'
import { Badge, Button, Input } from '@/components/ui/primitives'
import { cn } from '@/lib/utils'
import { useI18n } from '@/i18n'
import {
  KEY_ORIGIN_KEY,
  SOURCE_NAME_KEY,
  SOURCE_NOTE_KEY,
  SOURCE_STATUS_KEY
} from './historical-labels'

/**
 * 紧凑来源选择器：chip 只表达“可选的查询来源”，人工导入由下方动作按钮
 * 承担；公开目录默认待审核，保持不可选。Brave 未配置时在同一区域给出
 * 密钥输入，避免用户在一长串来源卡片里寻找配置入口。
 */
const SOURCE_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  'brave-search': Search,
  wayback: Archive,
  'public-directory': FolderOpen
}

const STATUS_TONE: Record<HistoricalSourceView['status'], 'success' | 'waiting' | 'paused' | 'failed'> = {
  ready: 'success',
  not_configured: 'waiting',
  review_required: 'paused',
  blocked: 'failed'
}

export function HistoricalSourceList({
  sources,
  selected,
  onToggle,
  keyStatus,
  keyInput,
  onKeyInput,
  onSaveKey,
  onClearKey,
  busy,
  locked = false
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
  locked?: boolean
}) {
  const { t } = useI18n()
  const [keyOpen, setKeyOpen] = useState(false)
  const networkSources = sources.filter((s) => s.kind !== 'manual_import')
  const brave = sources.find((s) => s.id === 'brave-search')

  return (
    <div className="space-y-3">
      <div
        className="flex flex-wrap items-center gap-2"
        role="group"
        aria-label={t('historical.sourcesTitle')}
      >
        {networkSources.map((source) => {
          const nameKey = SOURCE_NAME_KEY[source.id]
          const noteKey = SOURCE_NOTE_KEY[source.id]
          const name = nameKey ? t(nameKey) : source.displayName
          const selectable =
            (source.id === 'brave-search' || source.id === 'wayback') &&
            source.enabled &&
            source.configured &&
            !locked
          const checked = selectable && selected.has(source.id)
          const Icon = SOURCE_ICONS[source.id] ?? Info
          return (
            <button
              key={source.id}
              type="button"
              role="checkbox"
              aria-checked={checked}
              aria-label={name}
              disabled={!selectable}
              title={noteKey ? t(noteKey) : undefined}
              onClick={() => onToggle(source.id)}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--c-bg)]',
                checked
                  ? 'border-rose-500 bg-rose-500/10 text-app'
                  : 'border-app text-muted',
                selectable
                  ? 'hover:bg-surface-hover hover:text-app'
                  : 'cursor-not-allowed opacity-55'
              )}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span>{name}</span>
              {checked && <Check className="h-3.5 w-3.5 shrink-0 text-rose-500" />}
              {!selectable && (
                <Badge tone={STATUS_TONE[source.status]}>
                  {t(SOURCE_STATUS_KEY[source.status])}
                </Badge>
              )}
            </button>
          )
        })}
      </div>

      <p className="flex items-start gap-1.5 text-xs leading-relaxed text-subtle">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>{t('historical.sourcesNote')}</span>
      </p>

      {brave && !keyStatus?.configured && !keyOpen && (
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          disabled={busy}
          onClick={() => setKeyOpen(true)}
        >
          <KeyRound className="h-3.5 w-3.5" />
          {t('historical.searchKeyConfigure')}
        </Button>
      )}

      {brave && !keyStatus?.configured && keyOpen && (
        <div className="rounded-lg border border-app bg-surface p-3">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="historical-search-key"
              className="flex items-center gap-1.5 text-xs font-medium text-muted"
            >
              <KeyRound className="h-3.5 w-3.5" />
              {t('historical.searchKeyTitle')}
            </label>
            <button
              type="button"
              className="text-xs text-subtle hover:text-app"
              onClick={() => setKeyOpen(false)}
            >
              {t('historical.searchKeyCollapse')}
            </button>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <Input
              id="historical-search-key"
              type="password"
              value={keyInput}
              onChange={(e) => onKeyInput(e.target.value)}
              placeholder={t('historical.searchKeyPlaceholder')}
              autoComplete="off"
              spellCheck={false}
              aria-describedby="historical-search-key-hint"
              className="min-w-0"
            />
            <Button
              variant="outline"
              size="sm"
              className="shrink-0 whitespace-nowrap"
              disabled={busy || keyInput.trim().length < 8}
              onClick={onSaveKey}
            >
              {t('historical.searchKeySave')}
            </Button>
          </div>
          <p id="historical-search-key-hint" className="mt-2 text-xs leading-relaxed text-subtle">
            {t('historical.searchKeyHint')}
          </p>
        </div>
      )}

      {keyStatus?.configured && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-subtle">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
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
      )}

      {keyStatus?.configured &&
        keyStatus.origin === 'session' &&
        !keyStatus.persisted && (
          <p className="text-xs leading-relaxed text-amber-600 dark:text-amber-400">
            {t('historical.searchKeySessionNote')}
          </p>
        )}
    </div>
  )
}
