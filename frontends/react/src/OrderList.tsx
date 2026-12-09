import { useState } from 'react'
import { ordersQuery, parseOrders, statuses } from '../../common/orders'
import { ErrorMessage } from './ErrorMessage'
import { useApi } from './useApi'
import { useI18n } from './useI18n'

// @snippet list-orders
export function OrderList() {
  const { t, money } = useI18n()
  const [customer, setCustomer] = useState('')
  const [status, setStatus] = useState('')
  // A new query string is a new request: useApi cancels the previous one.
  const orders = useApi(ordersQuery(customer, status), parseOrders)

  let results
  if (orders.status === 'error') results = <ErrorMessage />
  else if (orders.status === 'loading') results = <p>{t('loading')}</p>
  else {
    const total = orders.data.reduce((sum, order) => sum + order.totalCents, 0)
    results = (
      <>
        <ul>
          {orders.data.length === 0 && <li><span>{t('empty')}</span></li>}
          {orders.data.map((order) => (
            <li key={order.id}>
              <a href={`#/orders/${order.id}`}>
                <span>
                  <strong>{order.number}</strong> {order.customer}
                  <span className="status">{t(order.status)}</span>
                </span>
                <span>{money(order.totalCents)}</span>
              </a>
            </li>
          ))}
        </ul>
        <p className="total">{t('total')}: {money(total)}</p>
      </>
    )
  }

  return (
    <>
      <form className="filters" role="search" onSubmit={(event) => event.preventDefault()}>
        <label>
          {t('search')}
          <input type="search" maxLength={80} value={customer} onChange={(event) => setCustomer(event.target.value)} />
        </label>
        <label>
          {t('statusFilter')}
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">{t('allStatuses')}</option>
            {statuses.map((value) => <option key={value} value={value}>{t(value)}</option>)}
          </select>
        </label>
      </form>
      {results}
    </>
  )
}
// @end
