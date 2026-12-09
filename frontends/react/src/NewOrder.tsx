import { useState, type FormEvent } from 'react'
import { ApiError, callApi, invalidFields, savedPassword } from '../../common/api'
import { parseEuros, parseOrder, statuses } from '../../common/orders'
import type { MessageKey } from '../../common/messages'
import { ErrorMessage } from './ErrorMessage'
import { useI18n } from './useI18n'

const fields = ['customer', 'totalCents', 'status', 'password'] as const

// @snippet create-order
export function NewOrder() {
  const { t } = useI18n()
  const [values, setValues] = useState({ customer: '', totalCents: '', status: 'pending', password: savedPassword() })
  const [invalid, setInvalid] = useState<string[]>([])
  const [state, setState] = useState<'idle' | 'saving' | 'error'>('idle')

  async function submit(event: FormEvent) {
    event.preventDefault()
    setState('saving')
    try {
      const { password, ...order } = values
      const body = { ...order, totalCents: parseEuros(order.totalCents) }
      const created = parseOrder(await callApi('/orders', { body, password }))
      location.hash = `#/orders/${created.id}`
    } catch (error) {
      const names = error instanceof ApiError ? invalidFields(error.status, error.body) : []
      if (names.length === 0) console.error(error)
      setInvalid(names)
      setState(names.length === 0 ? 'error' : 'idle')
    }
  }

  const labels: Record<(typeof fields)[number], MessageKey> = { customer: 'customer', totalCents: 'amount', status: 'status', password: 'password' }
  // No browser validation on purpose: the backend validates, and that is the code on display.
  return (
    <form noValidate onSubmit={submit}>
      {fields.map((name) => {
        const bad = invalid.includes(name)
        const props = {
          id: `field-${name}`,
          name,
          value: values[name],
          'aria-invalid': bad,
          'aria-describedby': bad ? `field-${name}-error` : undefined,
          onChange: (event: { target: { value: string } }) => setValues({ ...values, [name]: event.target.value }),
        }
        return [
          <label key={name}>
            {t(labels[name])}
            {name === 'status' ? (
              <select {...props}>
                {statuses.map((value) => <option key={value} value={value}>{t(value)}</option>)}
              </select>
            ) : (
              <input
                {...props}
                type={name === 'password' ? 'password' : undefined}
                inputMode={name === 'totalCents' ? 'decimal' : undefined}
                autoComplete="off"
              />
            )}
          </label>,
          <span key={`${name}-error`} className="field-error" id={`field-${name}-error`}>
            {bad ? t(`${name}Invalid` as MessageKey) : ''}
          </span>,
        ]
      })}
      <button type="submit" disabled={state === 'saving'}>{state === 'saving' ? t('saving') : t('create')}</button>
      {state === 'error' && <ErrorMessage />}
    </form>
  )
}
// @end
