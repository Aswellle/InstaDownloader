import { useEffect, useRef } from 'react'
import { AlertTriangle, X } from 'lucide-react'
import { AnimatePresence, motion } from 'framer-motion'
import { Button } from '@/components/ui/primitives'
import { useI18n } from '@/i18n'

/**
 * 破坏性操作确认框（模态）。
 *
 * 用于清空历史 / 清空缓存 / 退出登录 / 删除任务等不可轻易撤销的操作，
 * 防止误触或好奇点击造成无法挽回的结果。Enter 确认、Esc 取消；
 * 焦点默认落在"确认"上（Enter 直接执行是此类对话框的通行惯例），
 * 鼠标用户则会先看到醒目的红色按钮而非一划就点到的默认位置。
 */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel,
  danger = true,
  confirmVariant,
  onConfirm,
  onCancel
}: {
  open: boolean
  title: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  /** true = 红色确认按钮（删除/清空类）；false = 中性确认按钮 */
  danger?: boolean
  /** 非破坏性但需要强调的确认动作（如安装更新）使用主色按钮 */
  confirmVariant?: 'primary' | 'secondary'
  onConfirm: () => void
  onCancel: () => void
}) {
  const { t } = useI18n()
  const confirmRef = useRef<HTMLButtonElement>(null)
  // 模态遮罩联动 Windows 窗口控制按钮区底色（同 Dialog）
  useEffect(() => {
    if (!open) return
    void window.instadown.setChromeDim(true).catch(() => {})
    return () => {
      void window.instadown.setChromeDim(false).catch(() => {})
    }
  }, [open])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      // stopImmediatePropagation：确认框叠在 Dialog 之上时，两者的 keydown
      // 都挂在 window 上（capture vs bubble），stopPropagation 挡不住同元素
      // 的后续监听器 —— 必须用它才能保证一次 Esc 只关确认框这一层。
      if (e.key === 'Escape') {
        e.stopImmediatePropagation()
        onCancel()
      } else if (e.key === 'Enter') {
        const active = document.activeElement
        // 焦点在 Cancel/其它可交互控件上时，让原生 Enter 激活它；
        // 只有焦点不在这些控件上（或就在确认按钮上）才走全局确认。
        if (
          active instanceof HTMLElement &&
          active !== confirmRef.current &&
          active.matches('button, a, input, textarea, select')
        ) {
          return
        }
        e.preventDefault()
        e.stopImmediatePropagation()
        onConfirm()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, onConfirm, onCancel])

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.12 }}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-overlay p-6"
          /* 确认框不响应遮罩点击：这类对话框的意义就是强迫用户在两个明确
              选项里做出选择，点空关闭会让"确认/取消"形同虚设（Esc 保留，
              它是明确的键盘取消动作）。 */
        >
          <motion.div
            initial={{ scale: 0.96, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.96, opacity: 0 }}
            transition={{ duration: 0.14, ease: 'easeOut' }}
            role="alertdialog"
            aria-modal="true"
            data-closing={!open || undefined}
            className="relative w-full max-w-sm rounded-2xl border border-app bg-surface p-5 shadow-2xl"
          >
            <button
              type="button"
              onClick={onCancel}
              aria-label={t('common.close')}
              title={t('common.close')}
              className="absolute right-3 top-3 rounded-md p-1 text-subtle transition-colors hover:bg-surface-hover hover:text-app focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
            >
              <X className="h-4 w-4" />
            </button>
            <div className="flex items-start gap-3">
              <div
                className={
                  danger
                    ? 'mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rose-500/10'
                    : 'mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-sky-500/10'
                }
              >
                <AlertTriangle
                  className={danger ? 'h-4 w-4 text-rose-500' : 'h-4 w-4 text-sky-500'}
                />
              </div>
              <div className="min-w-0 pr-6">
                <h3 className="text-sm font-semibold text-app">{title}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-muted">{message}</p>
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="secondary" size="sm" onClick={onCancel}>
                {cancelLabel ?? t('common.cancel')}
              </Button>
              <Button
                ref={confirmRef}
                autoFocus
                variant={danger ? 'primary' : (confirmVariant ?? 'secondary')}
                size="sm"
                className={danger ? 'bg-rose-600 hover:bg-rose-700 active:bg-rose-800' : undefined}
                onClick={onConfirm}
              >
                {confirmLabel ?? t('common.confirm')}
              </Button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
