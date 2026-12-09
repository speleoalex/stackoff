import { Component, computed, inject } from '@angular/core';
import type { MessageKey } from '../../../common/messages';
import { CustomerStats } from './customer-stats';
import { I18nService } from './i18n.service';
import { NewOrder } from './new-order';
import { OrderDetail } from './order-detail';
import { OrderList } from './order-list';
import { RouteService } from './route.service';

@Component({
  selector: 'app-root',
  imports: [OrderList, OrderDetail, NewOrder, CustomerStats],
  template: `
    <main>
      <header>
        <h1>{{ i18n.t('appTitle') }}</h1>
        <button type="button" (click)="i18n.toggle()">{{ i18n.t('switchLanguage') }}</button>
      </header>
      <nav>
        @for (tab of tabs; track tab.view) {
          <a [href]="tab.href" [attr.aria-current]="tab.view === section() ? 'page' : null">{{ i18n.t(tab.label) }}</a>
        }
      </nav>
      <section aria-live="polite">
        @let current = route();
        @switch (current.view) {
          @case ('order') { <app-order-detail [id]="current.view === 'order' ? current.id : 0" /> }
          @case ('new') { <app-new-order /> }
          @case ('stats') { <app-customer-stats /> }
          @default { <app-order-list /> }
        }
      </section>
    </main>
  `,
})
export class App {
  protected readonly i18n = inject(I18nService);
  protected readonly route = inject(RouteService).route;
  protected readonly section = computed(() => (this.route().view === 'order' ? 'orders' : this.route().view));
  protected readonly tabs: { view: string; href: string; label: MessageKey }[] = [
    { view: 'orders', href: '#/orders', label: 'navOrders' },
    { view: 'new', href: '#/new', label: 'navNew' },
    { view: 'stats', href: '#/stats', label: 'navStats' },
  ];
}
