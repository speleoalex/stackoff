import { Component, inject, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { apiBase, authorization, invalidFields, rememberPassword, savedPassword } from '../../../common/api';
import { parseEuros, parseOrder, statuses } from '../../../common/orders';
import { I18nService } from './i18n.service';

// @snippet create-order
@Component({
  selector: 'app-new-order',
  // No browser validation on purpose: the backend validates, and that is the code on display.
  template: `
    <form novalidate (submit)="submit($event)">
      <label>
        {{ i18n.t('customer') }}
        <input #customerBox id="field-customer" autocomplete="off" [value]="customer()" (input)="customer.set(customerBox.value)"
               [attr.aria-invalid]="bad('customer')" [attr.aria-describedby]="bad('customer') ? 'field-customer-error' : null" />
      </label>
      <span class="field-error" id="field-customer-error">{{ bad('customer') ? i18n.t('customerInvalid') : '' }}</span>
      <label>
        {{ i18n.t('amount') }}
        <input #amountBox id="field-totalCents" inputmode="decimal" [value]="amount()" (input)="amount.set(amountBox.value)"
               [attr.aria-invalid]="bad('totalCents')" [attr.aria-describedby]="bad('totalCents') ? 'field-totalCents-error' : null" />
      </label>
      <span class="field-error" id="field-totalCents-error">{{ bad('totalCents') ? i18n.t('totalCentsInvalid') : '' }}</span>
      <label>
        {{ i18n.t('status') }}
        <select #statusBox id="field-status" (change)="status.set(statusBox.value)" [attr.aria-invalid]="bad('status')">
          @for (value of statuses; track value) {
            <option [value]="value" [selected]="value === status()">{{ i18n.t(value) }}</option>
          }
        </select>
      </label>
      <span class="field-error">{{ bad('status') ? i18n.t('statusInvalid') : '' }}</span>
      <label>
        {{ i18n.t('password') }}
        <input #passwordBox id="field-password" type="password" autocomplete="off" [value]="password()" (input)="password.set(passwordBox.value)"
               [attr.aria-invalid]="bad('password')" [attr.aria-describedby]="bad('password') ? 'field-password-error' : null" />
      </label>
      <span class="field-error" id="field-password-error">{{ bad('password') ? i18n.t('passwordInvalid') : '' }}</span>
      <button type="submit" [disabled]="state() === 'saving'">{{ state() === 'saving' ? i18n.t('saving') : i18n.t('create') }}</button>
      @if (state() === 'error') {
        <p class="error" role="alert">{{ i18n.t('error') }}</p>
      }
    </form>
  `,
})
export class NewOrder {
  protected readonly i18n = inject(I18nService);
  private readonly http = inject(HttpClient);
  protected readonly statuses = statuses;
  protected readonly customer = signal('');
  protected readonly amount = signal('');
  protected readonly status = signal('pending');
  protected readonly password = signal(savedPassword());
  protected readonly invalid = signal<string[]>([]);
  protected readonly state = signal<'idle' | 'saving' | 'error'>('idle');

  protected bad(field: string): boolean {
    return this.invalid().includes(field);
  }

  protected submit(event: Event): void {
    event.preventDefault();
    this.state.set('saving');
    const body = { customer: this.customer(), totalCents: parseEuros(this.amount()), status: this.status() };
    const password = this.password();
    const headers = { Authorization: authorization(password) };
    this.http.post(`${apiBase}/orders`, body, { headers }).subscribe({
      next: (data) => {
        rememberPassword(password, 201);
        location.hash = `#/orders/${parseOrder(data).id}`;
      },
      error: (error: HttpErrorResponse) => {
        rememberPassword(password, error.status);
        const names = invalidFields(error.status, error.error);
        if (names.length === 0) console.error(error);
        this.invalid.set(names);
        this.state.set(names.length === 0 ? 'error' : 'idle');
      },
    });
  }
}
// @end
