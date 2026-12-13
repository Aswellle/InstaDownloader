/**
 * 主窗口导航策略（纯函数，便于单测）。
 *
 * 渲染层加载的是本地应用页面，任何远程导航都会让远端页面继承
 * preload 暴露的 `window.instadown`，因此只允许：
 * - 当前 URL 本身（含仅 hash 变化）；
 * - 开发模式下与 Vite dev server 同源；
 * - 生产模式下同一个 file:// 入口文件。
 *
 * 服务端 3xx 由 `will-redirect` 单独拦截；窗口新开仍由
 * setWindowOpenHandler 拒绝并交给系统浏览器。
 */
export function isAllowedAppNavigation(
  currentUrl: string,
  targetUrl: string,
  devRendererUrl?: string | null
): boolean {
  if (!targetUrl) return false
  if (targetUrl === currentUrl) return true

  let current: URL
  let target: URL
  try {
    current = new URL(currentUrl)
    target = new URL(targetUrl)
  } catch {
    return false
  }

  if (devRendererUrl) {
    try {
      const dev = new URL(devRendererUrl)
      if (current.origin === dev.origin && target.origin === dev.origin) return true
    } catch {
      /* 非法的 dev URL 不提供额外放行 */
    }
  }

  if (current.protocol !== 'file:' || target.protocol !== 'file:') return false
  return current.pathname === target.pathname
}

export interface NavigationEventLike {
  preventDefault: () => void
}

export type NavigationListener = (event: NavigationEventLike, url: string) => void

export interface NavigationTargetLike {
  getURL: () => string
  onNavigate: (listener: NavigationListener) => void
  onRedirect: (listener: NavigationListener) => void
}

/**
 * 把策略挂到 webContents 的两个导航事件上。抽成可注入接口，单测可验证
 * 两个事件都被注册、且远程 URL 会调用 preventDefault（无需启动 Electron）。
 */
export function installNavigationGuard(
  target: NavigationTargetLike,
  devRendererUrl?: string | null
): void {
  const guard: NavigationListener = (event, url) => {
    if (!isAllowedAppNavigation(target.getURL(), url, devRendererUrl)) {
      event.preventDefault()
    }
  }
  target.onNavigate(guard)
  target.onRedirect(guard)
}
