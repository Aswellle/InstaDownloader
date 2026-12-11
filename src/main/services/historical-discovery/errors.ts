import type { HistoricalErrorCode } from '@shared/historical'

/**
 * 来源适配器的稳定错误：只暴露错误码与短原因，不携带 URL 凭据、
 * 响应体或 stack trace。IPC 层再映射为可翻译的界面文案。
 */
export class HistoricalSourceError extends Error {
  constructor(
    public readonly code: HistoricalErrorCode,
    message: string
  ) {
    super(message)
    this.name = 'HistoricalSourceError'
  }
}

export function isHistoricalSourceError(e: unknown): e is HistoricalSourceError {
  return e instanceof HistoricalSourceError
}

export function canceledError(): HistoricalSourceError {
  return new HistoricalSourceError('HI_CANCELED', 'canceled')
}
