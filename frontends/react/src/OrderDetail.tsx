import { parseOrder } from '../../common/orders'
import type { MessageKey } from '../../common/messages'
import { ErrorMessage } from './ErrorMessage'
import { useApi } from './useApi'
import { useI18n } from './useI18n'

// @snippet get-order
export function OrderDetail({ id }: { id: number }) {
  const { t, money } = useI18n()
  const order = useApi(`/orders/${id}`, parseOrder)
  const back = <p><a href="#/orders">{t('backToList')}</a></p>

  if (order.status === 'loading') return <p>{t('loading')}</p>
  if (order.status === 'error') {
    return order.httpStatus === 404 ? <><p role="alert">{t('notFound')}</p>{back}</> : <ErrorMessage />
  }
  const rows: [MessageKey, string][] = [
    ['customer', order.data.customer],
    ['amount', money(order.data.totalCents)],
    ['status', t(order.data.status)],
    ['createdBy', order.data.createdBy],
  ]
  return (
    <>
      <h2>{t('number')} {order.data.number}</h2>
      <dl>
        {rows.map(([label, value]) => [<dt key={`${label}-t`}>{t(label)}</dt>, <dd key={`${label}-d`}>{value}</dd>])}
      </dl>
      {back}
    </>
  )
}
// @end
