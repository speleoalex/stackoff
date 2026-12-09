import { useEffect, useState } from 'react'
import { ApiError, callApi } from '../../common/api'

export type ApiState<T> =
  | { status: 'loading' }
  | { status: 'error'; httpStatus: number | null }
  | { status: 'ready'; data: T }

// Loads one backend path and parses the answer. A new path cancels the request still running,
// so a slow answer for an old filter never overwrites a newer one.
export function useApi<T>(path: string, parse: (data: unknown) => T): ApiState<T> {
  const [state, setState] = useState<ApiState<T>>({ status: 'loading' })

  useEffect(() => {
    const controller = new AbortController()
    setState({ status: 'loading' })
    callApi(path, { signal: controller.signal })
      .then((data) => setState({ status: 'ready', data: parse(data) }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        console.error(error)
        setState({ status: 'error', httpStatus: error instanceof ApiError ? error.status : null })
      })
    return () => controller.abort()
  }, [path, parse])

  return state
}
