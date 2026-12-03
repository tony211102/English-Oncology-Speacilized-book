import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from './lib/db'
import { Library } from './components/Library'
import { Reader } from './components/Reader'
import { Settings } from './components/Settings'
import { CardsList } from './components/CardsList'
import { Review } from './components/Review'
import { Overview } from './components/Overview'

type Route = { name: 'library' } | { name: 'read'; id: number; page?: number } | { name: 'overview' } | { name: 'settings' } | { name: 'cards' } | { name: 'review' }

function parse(hash: string): Route {
  const [, a, b, c] = hash.split('/')
  if (a === 'read' && b) return { name: 'read', id: Number(b), page: c ? Number(c) : undefined }
  if (a === 'overview') return { name: 'overview' }
  if (a === 'settings') return { name: 'settings' }
  if (a === 'cards') return { name: 'cards' }
  if (a === 'review') return { name: 'review' }
  return { name: 'library' }
}

const go = (path: string) => (location.hash = path)

export default function App() {
  const [route, setRoute] = useState<Route>(() => parse(location.hash))
  const hasKey = useLiveQuery(
    async () => !!(await db.settings.get('geminiKey'))?.value || !!(await db.settings.get('openaiKey'))?.value,
    [],
  )

  useEffect(() => {
    const f = () => setRoute(parse(location.hash))
    window.addEventListener('hashchange', f)
    return () => window.removeEventListener('hashchange', f)
  }, [])

  if (route.name === 'read') return <Reader key={`${route.id}/${route.page ?? ''}`} bookId={route.id} startPage={route.page} onBack={() => go('#/')} />

  return (
    <div className="shell">
      <nav className="topnav">
        <a className="brand" href="#/">
          <span className="logo">M</span> MedReader
        </a>
        <a className={route.name === 'library' ? 'active' : ''} href="#/">Thư viện</a>
        <a className={route.name === 'overview' ? 'active' : ''} href="#/overview">Tổng quan</a>
        <a className={route.name === 'cards' || route.name === 'review' ? 'active' : ''} href="#/cards">Flashcard</a>
        <span className="spacer" />
        <a className={route.name === 'settings' ? 'active' : ''} href="#/settings">⚙︎ Cài đặt</a>
      </nav>
      {hasKey === false && route.name !== 'settings' && (
        <div className="banner">
          Chưa có API key (Gemini hoặc OpenAI) nên chưa tra từ được. <a href="#/settings">Vào Cài đặt →</a>
        </div>
      )}
      <main>
        {route.name === 'library' && <Library onOpen={(id) => go(`#/read/${id}`)} />}
        {route.name === 'overview' && <Overview />}
        {route.name === 'settings' && <Settings onDone={() => go('#/')} />}
        {route.name === 'cards' && <CardsList onReview={() => go('#/review')} />}
        {route.name === 'review' && <Review onExit={() => go('#/cards')} />}
      </main>
    </div>
  )
}
