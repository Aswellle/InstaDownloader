import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { HistoricalSearchKeyStatus } from '@shared/historical'

/**
 * 搜索 API Key 的独立存储（与 Instagram 会话文件完全分开）。
 *
 * - 加密可用：safeStorage 加密后写入 historical-secrets.bin；
 * - 加密不可用：只保存在本次进程内存，绝不落明文盘；
 * - 环境变量（开发/CI）优先级最高，便于无界面运行。
 *
 * 任何路径都不记录 Key；status 只暴露是否配置与存储来源。
 */

export interface SecretCipher {
  isAvailable(): boolean
  encrypt(plain: string): Buffer
  decrypt(data: Buffer): string
}

export class HistoricalSecrets {
  private sessionKey: string | null = null
  private cachedFileKey: string | null | undefined

  constructor(
    private readonly opts: {
      filePath: string
      cipher: SecretCipher
      envKey?: string | null
    }
  ) {}

  getBraveKey(): string | null {
    const env = this.opts.envKey?.trim()
    if (env) return env
    if (this.sessionKey) return this.sessionKey
    if (!this.opts.cipher.isAvailable()) return null
    if (this.cachedFileKey !== undefined) return this.cachedFileKey
    try {
      const data = readFileSync(this.opts.filePath)
      const plain = this.opts.cipher.decrypt(data).trim()
      this.cachedFileKey = plain || null
    } catch {
      this.cachedFileKey = null
    }
    return this.cachedFileKey
  }

  status(): HistoricalSearchKeyStatus {
    const env = this.opts.envKey?.trim()
    if (env) return { configured: true, persisted: true, origin: 'env' }
    if (this.sessionKey) {
      return {
        configured: true,
        persisted: this.opts.cipher.isAvailable(),
        origin: 'session'
      }
    }
    const key = this.getBraveKey()
    if (key) return { configured: true, persisted: true, origin: 'encrypted' }
    return { configured: false, persisted: this.opts.cipher.isAvailable(), origin: null }
  }

  setBraveKey(value: string | null): HistoricalSearchKeyStatus {
    this.sessionKey = null
    this.cachedFileKey = undefined
    if (value == null || value.trim() === '') {
      try {
        if (existsSync(this.opts.filePath)) unlinkSync(this.opts.filePath)
      } catch {
        /* 删除失败：下次启动仍会读到旧 Key，但不阻断当前流程 */
      }
      return this.status()
    }

    const key = value.trim()
    if (this.opts.cipher.isAvailable()) {
      const encrypted = this.opts.cipher.encrypt(key)
      mkdirSync(dirname(this.opts.filePath), { recursive: true })
      writeFileSync(this.opts.filePath, encrypted, { mode: 0o600 })
      this.cachedFileKey = key
      return this.status()
    }

    // 无加密能力：仅本次会话有效，不写明文
    this.sessionKey = key
    return this.status()
  }
}
