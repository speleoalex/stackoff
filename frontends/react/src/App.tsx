import { CustomerStats } from './CustomerStats'
import { NewOrder } from './NewOrder'
import { OrderDetail } from './OrderDetail'
import { OrderList } from './OrderList'
import { useI18n } from './useI18n'
import { useRoute } from './useRoute'
import type { MessageKey } from '../../common/messages'

const tabs: { view: string; href: string; label: MessageKey }[] = [
  { view: 'orders', href: '#/orders', label: 'navOrders' },
  { view: 'new', href: '#/new', label: 'navNew' },
  { view: 'stats', href: '#/stats', label: 'navStats' },
]

export default function App() {
  const { t, toggle } = useI18n()
  const route = useRoute()
  const section = route.view === 'order' ? 'orders' : route.view

  let view
  if (route.view === 'order') view = <OrderDetail id={route.id} />
  else if (route.view === 'new') view = <NewOrder />
  else if (route.view === 'stats') view = <CustomerStats />
  else view = <OrderList />

  return (
    <main>
      <header>
        <h1>{t('appTitle')}</h1>
        <button type="button" onClick={toggle}>
          {t('switchLanguage')}
        </button>
      </header>
      <nav>
        {tabs.map((tab) => (
          <a key={tab.view} href={tab.href} aria-current={tab.view === section ? 'page' : undefined}>
            {t(tab.label)}
          </a>
        ))}
      </nav>
      <section aria-live="polite">{view}</section>
    </main>
  )
}
