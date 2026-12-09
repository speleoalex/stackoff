import { createContext, useContext } from 'react'
import type { Language, MessageKey } from '../../common/messages'

export interface I18n {
  language: Language
  t: (key: MessageKey) => string
  money: (cents: number) => string
  toggle: () => void
}

export const I18nContext = createContext<I18n | null>(null)

export function useI18n(): I18n {
  const i18n = useContext(I18nContext)
  if (!i18n) throw new Error('useI18n must be used inside <I18nProvider>')
  return i18n
}
