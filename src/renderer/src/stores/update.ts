import { create } from 'zustand'
import {
  readDismissedVersion,
  writeDismissedVersion,
  type UpdateState
} from '@shared/update'

interface UpdateStore {
  /** 主进程权威状态；null 表示尚未收到首帧 */
  state: UpdateState | null
  /** 用户忽略过的版本（localStorage，按版本号记忆） */
  dismissedVersion: string | null
  /** 仅本次会话隐藏（下载中关闭横幅，不写入忽略记录） */
  hiddenForSession: boolean
  setState: (state: UpdateState) => void
  loadDismissed: () => void
  dismiss: () => void
  clearDismissed: () => void
  hideForSession: () => void
  check: () => Promise<void>
  download: () => Promise<void>
  install: () => Promise<void>
}

function storage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

export const useUpdateStore = create<UpdateStore>((set, get) => ({
  state: null,
  dismissedVersion: null,
  hiddenForSession: false,

  setState: (state) =>
    set((prev) => ({
      state,
      // 下载完成/安装中/新版本可用时恢复可见；只有下载中的手动关闭保留到本阶段结束
      hiddenForSession: state.phase === 'downloading' ? prev.hiddenForSession : false
    })),

  loadDismissed: () => set({ dismissedVersion: readDismissedVersion(storage()) }),

  dismiss: () => {
    const latest = get().state?.latestVersion
    if (!latest) return
    writeDismissedVersion(storage(), latest)
    set({ dismissedVersion: latest, hiddenForSession: true })
  },

  clearDismissed: () => {
    writeDismissedVersion(storage(), null)
    set({ dismissedVersion: null, hiddenForSession: false })
  },

  hideForSession: () => set({ hiddenForSession: true }),

  check: async () => {
    set({ hiddenForSession: false })
    const state = await window.instadown.update.check()
    set({ state })
  },

  download: async () => {
    // 用户主动更新后，忽略记录不再阻止横幅展示进度/完成状态
    writeDismissedVersion(storage(), null)
    set({ dismissedVersion: null, hiddenForSession: false })
    const state = await window.instadown.update.download()
    set({ state })
  },

  install: async () => {
    const state = await window.instadown.update.install()
    set({ state })
  }
}))
