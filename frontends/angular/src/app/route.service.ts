import { Injectable, signal } from '@angular/core';
import { parseRoute, routeHash, type Route } from '../../../common/orders';

// The URL is the state: the view comes from the hash, and an unknown hash is replaced
// (no new history entry) by the canonical URL of the view it falls back to.
// Plain hash links instead of @angular/router, like the other two frontends.
@Injectable({ providedIn: 'root' })
export class RouteService {
  readonly route = signal<Route>(this.read());

  constructor() {
    window.addEventListener('hashchange', () => this.route.set(this.read()));
  }

  private read(): Route {
    const route = parseRoute(location.hash);
    if (location.hash !== routeHash(route)) location.replace(routeHash(route));
    return route;
  }
}
