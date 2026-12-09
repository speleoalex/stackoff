import { parseStats } from '../../common/orders'
import { ErrorMessage } from './ErrorMessage'
import { useApi } from './useApi'
import { useI18n } from './useI18n'

// @snippet customer-stats
export function CustomerStats() {
  const { t, money } = useI18n()
  const stats = useApi('/stats/customers', parseStats)

  if (stats.status === 'loading') return <p>{t('loading')}</p>
  if (stats.status === 'error') return <ErrorMessage />
  return (
    <table>
      <thead>
        <tr>
          <th scope="col">{t('customer')}</th>
          <th scope="col" className="number">{t('orders')}</th>
          <th scope="col" className="number">{t('total')}</th>
        </tr>
      </thead>
      <tbody>
        {stats.data.map((row) => (
          <tr key={row.customer}>
            <td>{row.customer}</td>
            <td className="number">{row.orders}</td>
            <td className="number">{money(row.totalCents)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
// @end
