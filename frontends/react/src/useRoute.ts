import { useEffect, useSyncExternalStore } from 'react'
import { parseRoute, routeHash, type Route } from '../../common/orders'

function subscribe(onChange: () => void) {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

// The URL is the state: the view comes from the hash, and an unknown hash is replaced
// (no new history entry) by the canonical URL of the view it falls back to.
export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => location.hash)
  const route = parseRoute(hash)
  const canonical = routeHash(route)
  useEffect(() => {
    if (hash !== canonical) location.replace(canonical)
  }, [hash, canonical])
  return route
}
