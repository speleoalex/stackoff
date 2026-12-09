import { useEffect, useState, type ReactNode } from 'react'
import { detectLanguage, formatMoney, messages, type Language, type MessageKey } from '../../common/messages'
import { I18nContext } from './useI18n'

// Wraps the app: every component below reads the language with useI18n().
export function I18nProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<Language>(detectLanguage)

  useEffect(() => {
    document.documentElement.lang = language
    document.title = `${messages[language].appTitle} · React`
  }, [language])

  const i18n = {
    language,
    t: (key: MessageKey) => messages[language][key],
    money: (cents: number) => formatMoney(cents, language),
    toggle: () => setLanguage((current) => (current === 'it' ? 'en' : 'it')),
  }
  return <I18nContext value={i18n}>{children}</I18nContext>
}
