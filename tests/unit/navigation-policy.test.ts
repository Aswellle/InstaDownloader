import { describe, expect, it } from 'vitest'
import {
  installNavigationGuard,
  isAllowedAppNavigation,
  type NavigationListener
} from '../../src/main/services/navigation-policy'

const fileUrl = 'file:///C:/app/out/renderer/index.html'
const devUrl = 'http://localhost:5173/'

describe('isAllowedAppNavigation', () => {
  it('允许当前 URL 与仅 hash 变化', () => {
    expect(isAllowedAppNavigation(fileUrl, fileUrl)).toBe(true)
    expect(isAllowedAppNavigation(`${fileUrl}#/library`, fileUrl)).toBe(true)
    expect(isAllowedAppNavigation(fileUrl, `${fileUrl}#/settings`)).toBe(true)
  })

  it('允许开发模式同源导航', () => {
    expect(isAllowedAppNavigation(devUrl, 'http://localhost:5173/?x=1', devUrl)).toBe(true)
  })

  it('拒绝远程页面与不同 file 路径', () => {
    expect(isAllowedAppNavigation(fileUrl, 'https://evil.example/')).toBe(false)
    expect(isAllowedAppNavigation(fileUrl, 'file:///C:/Windows/System32/calc.exe')).toBe(false)
    expect(isAllowedAppNavigation(devUrl, 'http://127.0.0.1:5173/', devUrl)).toBe(false)
  })

  it('拒绝空值、非法 URL 与非 file 协议', () => {
    expect(isAllowedAppNavigation('', '')).toBe(false)
    expect(isAllowedAppNavigation(fileUrl, 'not a url')).toBe(false)
    expect(isAllowedAppNavigation(fileUrl, 'javascript:alert(1)')).toBe(false)
  })
})

describe('installNavigationGuard', () => {
  function setup(currentUrl: string) {
    const handlers: { navigate?: NavigationListener; redirect?: NavigationListener } = {}
    installNavigationGuard({
      getURL: () => currentUrl,
      onNavigate: (listener) => (handlers.navigate = listener),
      onRedirect: (listener) => (handlers.redirect = listener)
    })
    return handlers
  }

  it('同时注册 will-navigate 与 will-redirect', () => {
    const handlers = setup(fileUrl)
    expect(handlers.navigate).toBeTypeOf('function')
    expect(handlers.redirect).toBeTypeOf('function')
  })

  it('远程导航调用 preventDefault，应用内导航放行', () => {
    const handlers = setup(fileUrl)
    for (const listener of [handlers.navigate!, handlers.redirect!]) {
      let prevented = false
      listener({ preventDefault: () => (prevented = true) }, 'https://evil.example/')
      expect(prevented).toBe(true)

      let allowedPrevented = false
      listener(
        { preventDefault: () => (allowedPrevented = true) },
        `${fileUrl}#/library`
      )
      expect(allowedPrevented).toBe(false)
    }
  })
})
