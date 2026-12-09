import { Injectable, effect, signal } from '@angular/core';
import { detectLanguage, formatMoney, messages, type Language, type MessageKey } from '../../../common/messages';

// One instance for the whole app (providedIn: 'root'): every component that injects it shares the language.
@Injectable({ providedIn: 'root' })
export class I18nService {
  readonly language = signal<Language>(detectLanguage());

  constructor() {
    effect(() => {
      document.documentElement.lang = this.language();
      document.title = `${messages[this.language()].appTitle} · Angular`;
    });
  }

  t(key: MessageKey): string {
    return messages[this.language()][key];
  }

  money(cents: number): string {
    return formatMoney(cents, this.language());
  }

  toggle(): void {
    this.language.update((language) => (language === 'it' ? 'en' : 'it'));
  }
}
