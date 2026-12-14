import { useEffect, useRef, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useI18n } from '@/i18n'

export function Dialog({
  open,
  onClose,
  title,
  children,
  footer,
  wide = false,
  bodyScroll = true,
  panelClassName
}: {
  open: boolean
  onClose: () => void
  title?: string
  children: ReactNode
  /** 固定在滚动区之外的页脚，适合放「完成/我知道了」等显式退出动作 */
  footer?: ReactNode
  wide?: boolean
  /** 内容区是否可滚动；媒体查看器等"自身已适配高度"的模态应关掉，
   *  否则右侧会出现一条几乎不动、令人困惑的滚动条 */
  bodyScroll?: boolean
  /** 覆盖面板尺寸（媒体查看器需要比常规对话框更大的画布） */
  panelClassName?: string
}) {
  const { t } = useI18n()
  const dialogRef = useRef<HTMLDivElement>(null)
  // 模态遮罩盖暗网页内容，但 Windows 原生窗口控制按钮区不受遮罩影响 ——
  // 不同步时按钮区像一块孤岛。开合时通知主进程联动调暗/还原按钮区底色。
  useEffect(() => {
    if (!open) return
    void window.instadown.setChromeDim(true).catch(() => {})
    return () => {
      void window.instadown.setChromeDim(false).catch(() => {})
    }
  }, [open])
  useEffect(() => {
    if (!open) return
    const prevFocus = document.activeElement as HTMLElement | null
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // 对话框自己消费 Esc，一次按键只关一层；stopImmediatePropagation
        // 阻止 App 的全局逐级返回在同一次事件里继续执行。exit 动画中的
        // 残留节点由 data-closing 标记，App 侧不会再把后续 Esc 吞掉。
        e.stopImmediatePropagation()
        onClose()
      }
      if (e.key === 'Tab') {
        const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        )
        if (!focusable || focusable.length === 0) return
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
      }
    }
    window.addEventListener('keydown', onKey)
    const dialog = dialogRef.current
    // 带 autoFocus 的控件已经取得焦点时不再抢焦点；否则保持原行为
    // （第一个按钮/输入框），避免改变现有设置等弹窗的焦点习惯。
    if (dialog && !dialog.contains(document.activeElement)) {
      const focusTarget = dialog.querySelector<HTMLElement>(
        '[data-autofocus], button, input, [tabindex]:not([tabindex="-1"])'
      )
      focusTarget?.focus()
    }
    return () => {
      window.removeEventListener('keydown', onKey)
      prevFocus?.focus()
    }
  }, [open, onClose])

  return (
    <AnimatePresence>
      {open && (
        // 遮罩只负责视觉隔离：产品规则要求所有带遮罩的弹窗/浮窗都不能
        // 因为误点外部而关闭，只能通过显式动作（右上角 ×、取消/完成按钮
        // 或 Esc）退出。
        <motion.div
          className="fixed inset-0 z-50 flex items-center justify-center bg-overlay p-6"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
        >
          <motion.div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            data-closing={!open || undefined}
            aria-labelledby={title ? 'dialog-title' : undefined}
            className={cn(
              'flex max-h-[85vh] w-full flex-col overflow-hidden rounded-2xl border border-app bg-surface shadow-2xl',
              wide ? 'max-w-3xl' : 'max-w-md',
              panelClassName
            )}
          >
            {title && (
              <div className="flex items-center justify-between border-b border-app px-5 py-3.5">
              <h2 id="dialog-title" className="text-sm font-semibold text-app">{title}</h2>
                <button
                  className="rounded-md p-1 text-subtle hover:bg-surface-hover hover:text-app"
                  onClick={onClose}
                  aria-label={t('common.close')}
                  title={t('common.close')}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}
            <div
              className={cn(
                'min-h-0 flex-1',
                // 不滚动的内容（媒体查看器）用纵向 flex 传递确定高度，
                // 让内部百分比尺寸有可解析的父高度。
                bodyScroll ? 'overflow-y-auto' : 'flex flex-col overflow-hidden'
              )}
            >
              {children}
            </div>
            {footer && (
              <div className="flex shrink-0 justify-end border-t border-app px-5 py-3">
                {footer}
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
