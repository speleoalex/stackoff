import { Component, inject } from '@angular/core';
import { httpResource } from '@angular/common/http';
import { apiBase } from '../../../common/api';
import { parseStats } from '../../../common/orders';
import { I18nService } from './i18n.service';

// @snippet customer-stats
@Component({
  selector: 'app-customer-stats',
  template: `
    @if (stats.error()) {
      <p class="error" role="alert">{{ i18n.t('error') }}</p>
    } @else if (stats.isLoading()) {
      <p>{{ i18n.t('loading') }}</p>
    } @else {
      <table>
        <thead>
          <tr>
            <th scope="col">{{ i18n.t('customer') }}</th>
            <th scope="col" class="number">{{ i18n.t('orders') }}</th>
            <th scope="col" class="number">{{ i18n.t('total') }}</th>
          </tr>
        </thead>
        <tbody>
          @for (row of stats.value(); track row.customer) {
            <tr>
              <td>{{ row.customer }}</td>
              <td class="number">{{ row.orders }}</td>
              <td class="number">{{ i18n.money(row.totalCents) }}</td>
            </tr>
          }
        </tbody>
      </table>
    }
  `,
})
export class CustomerStats {
  protected readonly i18n = inject(I18nService);
  protected readonly stats = httpResource(() => `${apiBase}/stats/customers`, { parse: parseStats, defaultValue: [] });
}
// @end
