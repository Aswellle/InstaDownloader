import { Aperture, MousePointerClick, Download, FolderTree, History } from 'lucide-react'
import { motion } from 'framer-motion'
import { Button } from '@/components/ui/primitives'
import { useI18n } from '@/i18n'

export function EmptyState({
  onExample,
  onHistorical
}: {
  onExample: (text: string) => void
  onHistorical: () => void
}) {
  const { t } = useI18n()
  const STEPS = [
    { icon: Aperture, title: t('home.steps.paste'), desc: t('home.steps.pasteDesc') },
    { icon: MousePointerClick, title: t('home.steps.preview'), desc: t('home.steps.previewDesc') },
    { icon: Download, title: t('home.steps.batch'), desc: t('home.steps.batchDesc') },
    { icon: FolderTree, title: t('home.steps.manage'), desc: t('home.steps.manageDesc') }
  ]
  return (
    <div className="flex h-full flex-col items-center justify-center px-8 pb-16">
      <motion.div
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3 }}
        className="flex flex-col items-center text-center"
      >
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-rose-500 to-orange-400 shadow-lg shadow-rose-500/20">
          <Aperture className="h-8 w-8 text-white" />
        </div>
        <h1 className="mt-5 text-xl font-semibold text-app">{t('home.tagline')}</h1>
        <p className="mt-2 max-w-md text-sm text-muted">{t('home.subtitle')}</p>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-xs text-subtle">
          {t('home.tryLabel')}
          <Chip onClick={() => onExample('instagram')}>instagram</Chip>
          <Chip onClick={() => onExample('https://www.instagram.com/instagram/')}>
            {t('home.exampleProfile')}
          </Chip>
          <Chip onClick={() => onExample('https://www.instagram.com/p/B1LbfVPlwIA/')}>
            {t('home.examplePost')}
          </Chip>
        </div>
      </motion.div>

      <div className="mt-10 grid w-full max-w-2xl grid-cols-1 gap-3 sm:grid-cols-2">
        {STEPS.map((s, i) => (
          <motion.div
            key={s.title}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25, delay: 0.08 + i * 0.06 }}
            className="flex items-start gap-3 rounded-xl border border-app bg-surface/50 p-3.5"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-hover">
              <s.icon className="h-4.5 w-4.5 text-rose-400" />
            </div>
            <div>
              <div className="text-sm font-medium text-app">
                {i + 1}. {s.title}
              </div>
              <div className="mt-0.5 text-xs text-subtle">{s.desc}</div>
            </div>
          </motion.div>
        ))}
      </div>

      {/* 主流程之外的第二条入口：主页没有帖子时，用户仍能开始历史查找。 */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, delay: 0.34 }}
        className="mt-6 flex w-full max-w-2xl items-start gap-3 rounded-xl border border-dashed border-app-strong bg-surface/40 p-3.5"
      >
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-hover">
          <History className="h-4.5 w-4.5 text-rose-400" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium text-app">{t('home.historical')}</div>
          <div className="mt-0.5 text-xs leading-relaxed text-subtle">
            {t('home.historicalHint')}
          </div>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="shrink-0 self-center"
          onClick={onHistorical}
        >
          {t('historical.actions.discover')}
        </Button>
      </motion.div>
    </div>
  )
}

function Chip({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="rounded-full border border-app-strong px-2.5 py-1 text-xs text-muted transition-colors hover:border-rose-500/60 hover:text-rose-300"
    >
      {children}
    </button>
  )
}
