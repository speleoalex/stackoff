import { Component, computed, inject, input } from '@angular/core';
import { HttpErrorResponse, httpResource } from '@angular/common/http';
import { apiBase } from '../../../common/api';
import { parseOrder } from '../../../common/orders';
import { I18nService } from './i18n.service';

// @snippet get-order
@Component({
  selector: 'app-order-detail',
  template: `
    @if (notFound()) {
      <p role="alert">{{ i18n.t('notFound') }}</p>
    } @else if (order.error()) {
      <p class="error" role="alert">{{ i18n.t('error') }}</p>
    } @else if (order.value(); as order) {
      <h2>{{ i18n.t('number') }} {{ order.number }}</h2>
      <dl>
        <dt>{{ i18n.t('customer') }}</dt><dd>{{ order.customer }}</dd>
        <dt>{{ i18n.t('amount') }}</dt><dd>{{ i18n.money(order.totalCents) }}</dd>
        <dt>{{ i18n.t('status') }}</dt><dd>{{ i18n.t(order.status) }}</dd>
        <dt>{{ i18n.t('createdBy') }}</dt><dd>{{ order.createdBy }}</dd>
      </dl>
    } @else {
      <p>{{ i18n.t('loading') }}</p>
    }
    @if (!order.isLoading()) {
      <p><a href="#/orders">{{ i18n.t('backToList') }}</a></p>
    }
  `,
})
export class OrderDetail {
  readonly id = input.required<number>();
  protected readonly i18n = inject(I18nService);
  protected readonly order = httpResource(() => `${apiBase}/orders/${this.id()}`, { parse: parseOrder });
  protected readonly notFound = computed(() => (this.order.error() as HttpErrorResponse | undefined)?.status === 404);
}
// @end
