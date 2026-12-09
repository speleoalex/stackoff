import { useI18n } from './useI18n'

export function ErrorMessage() {
  const { t } = useI18n()
  return <p className="error" role="alert">{t('error')}</p>
}
