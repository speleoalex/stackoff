import { Component, computed, inject, signal } from '@angular/core';
import { httpResource } from '@angular/common/http';
import { apiBase } from '../../../common/api';
import { ordersQuery, parseOrders, statuses } from '../../../common/orders';
import { I18nService } from './i18n.service';

// @snippet list-orders
@Component({
  selector: 'app-order-list',
  template: `
    <form class="filters" role="search" (submit)="$event.preventDefault()">
      <label>
        {{ i18n.t('search') }}
        <input #box type="search" maxlength="80" [value]="customer()" (input)="customer.set(box.value)" />
      </label>
      <label>
        {{ i18n.t('statusFilter') }}
        <select #select (change)="status.set(select.value)">
          <option value="">{{ i18n.t('allStatuses') }}</option>
          @for (value of statuses; track value) {
            <option [value]="value" [selected]="value === status()">{{ i18n.t(value) }}</option>
          }
        </select>
      </label>
    </form>
    @if (orders.error()) {
      <p class="error" role="alert">{{ i18n.t('error') }}</p>
    } @else if (orders.isLoading()) {
      <p>{{ i18n.t('loading') }}</p>
    } @else {
      <ul>
        @for (order of orders.value(); track order.id) {
          <li>
            <a [href]="'#/orders/' + order.id">
              <span>
                <strong>{{ order.number }}</strong> {{ order.customer }}
                <span class="status">{{ i18n.t(order.status) }}</span>
              </span>
              <span>{{ i18n.money(order.totalCents) }}</span>
            </a>
          </li>
        } @empty {
          <li><span>{{ i18n.t('empty') }}</span></li>
        }
      </ul>
      <p class="total">{{ i18n.t('total') }}: {{ i18n.money(total()) }}</p>
    }
  `,
})
export class OrderList {
  protected readonly i18n = inject(I18nService);
  protected readonly statuses = statuses;
  protected readonly customer = signal('');
  protected readonly status = signal('');
  // httpResource runs again when a signal it reads changes, cancelling the request in flight.
  protected readonly orders = httpResource(() => apiBase + ordersQuery(this.customer(), this.status()), {
    parse: parseOrders,
    defaultValue: [],
  });
  protected readonly total = computed(() =>
    this.orders.hasValue() ? this.orders.value().reduce((sum, order) => sum + order.totalCents, 0) : 0,
  );
}
// @end
