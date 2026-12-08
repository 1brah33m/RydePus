/**
 * Typed HTTP error for non-2xx API responses. Lives in its own module (no
 * imports) so unit tests and non-Vite runtimes can reference it without
 * pulling in the network client.
 */
export class ApiError extends Error {
  readonly status: number
  readonly code?: string

  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}
