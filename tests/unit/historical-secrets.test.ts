import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { HistoricalSecrets, type SecretCipher } from '../../src/main/services/historical-secrets'

/**
 * 搜索 Key 存储：加密可用时落盘但不可读明文；不可用时只留内存；
 * 清除会删除独立密钥文件；环境变量优先。
 */

function cipher(available: boolean): SecretCipher {
  return {
    isAvailable: () => available,
    encrypt: (plain) => Buffer.from(`enc:${Buffer.from(plain).toString('base64')}`),
    decrypt: (data) => {
      const text = data.toString()
      if (!text.startsWith('enc:')) throw new Error('bad ciphertext')
      return Buffer.from(text.slice(4), 'base64').toString()
    }
  }
}

describe('HistoricalSecrets', () => {
  it('加密可用：落盘不含明文，可跨实例读取', () => {
    const dir = mkdtempSync(join(tmpdir(), 'instadown-secrets-'))
    try {
      const filePath = join(dir, 'historical-secrets.bin')
      const svc = new HistoricalSecrets({ filePath, cipher: cipher(true) })
      expect(svc.status()).toMatchObject({ configured: false, persisted: true, origin: null })
      const status = svc.setBraveKey('BSA-test-key-123456')
      expect(status).toMatchObject({ configured: true, persisted: true, origin: 'encrypted' })
      expect(svc.getBraveKey()).toBe('BSA-test-key-123456')
      expect(existsSync(filePath)).toBe(true)
      const raw = readFileSync(filePath).toString()
      expect(raw).not.toContain('BSA-test-key-123456')

      const again = new HistoricalSecrets({ filePath, cipher: cipher(true) })
      expect(again.getBraveKey()).toBe('BSA-test-key-123456')
      expect(again.status()).toMatchObject({ configured: true, origin: 'encrypted' })

      again.setBraveKey(null)
      expect(existsSync(filePath)).toBe(false)
      expect(again.getBraveKey()).toBeNull()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('加密不可用：只在会话内有效，不写文件', () => {
    const dir = mkdtempSync(join(tmpdir(), 'instadown-secrets-'))
    try {
      const filePath = join(dir, 'historical-secrets.bin')
      const svc = new HistoricalSecrets({ filePath, cipher: cipher(false) })
      const status = svc.setBraveKey('BSA-session-key-1')
      expect(status).toMatchObject({ configured: true, persisted: false, origin: 'session' })
      expect(svc.getBraveKey()).toBe('BSA-session-key-1')
      expect(existsSync(filePath)).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('环境变量优先于文件与内存', () => {
    const dir = mkdtempSync(join(tmpdir(), 'instadown-secrets-'))
    try {
      const svc = new HistoricalSecrets({
        filePath: join(dir, 'historical-secrets.bin'),
        cipher: cipher(true),
        envKey: 'BSA-env-key-1234'
      })
      expect(svc.status()).toMatchObject({ configured: true, persisted: true, origin: 'env' })
      expect(svc.getBraveKey()).toBe('BSA-env-key-1234')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
