import { useEffect, useState, type FormEvent } from 'react'
import SatelliteAuthForm from '../components/SatelliteAuthForm'
import { authenticateSatelliteUser } from '../utils/satelliteAuth'
import EquipmentAccountingTable from './EquipmentAccountingTable'

const TOKEN_KEY = 'equipment-accounting-token'

export default function EquipmentAccountingPage() {
  const [token, setToken] = useState(() => sessionStorage.getItem(TOKEN_KEY))
  const [user, setUser] = useState<string | null>(null)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sessionError, setSessionError] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    if (!token) return
    const controller = new AbortController()
    async function checkSession(): Promise<void> {
      try {
        const response = await fetch('/api/satellites/session', {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
          signal: controller.signal,
        })
        if (controller.signal.aborted) return
        if (response.status === 401) {
          sessionStorage.removeItem(TOKEN_KEY)
          setUser(null)
          setToken(null)
          setError('Сессия истекла. Войдите снова.')
          return
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const payload: unknown = await response.json()
        if (!payload || typeof payload !== 'object' || !('user' in payload)
          || typeof payload.user !== 'string' || !['ADM', 'ВГГФ', 'СГГФ', 'ТГГФ', 'ОГГФ'].includes(payload.user)) {
          throw new Error('Сервер вернул некорректные данные сессии')
        }
        if (!controller.signal.aborted) {
          setUser(payload.user)
          setSessionError(null)
        }
      } catch (requestError) {
        if (!controller.signal.aborted) {
          setUser(null)
          setSessionError(requestError instanceof Error ? requestError.message : 'Не удалось проверить сессию')
        }
      }
    }
    void checkSession()
    const interval = window.setInterval(() => void checkSession(), 60_000)
    return () => {
      controller.abort()
      window.clearInterval(interval)
    }
  }, [token, retry])

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    setLoading(true)
    setError(null)
    try {
      const session = await authenticateSatelliteUser(username, password)
      sessionStorage.setItem(TOKEN_KEY, session.token)
      setPassword('')
      setSessionError(null)
      setToken(session.token)
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Ошибка авторизации')
    } finally {
      setLoading(false)
    }
  }

  function logout(): void {
    sessionStorage.removeItem(TOKEN_KEY)
    setUser(null)
    setToken(null)
    setPassword('')
    setError(null)
    setSessionError(null)
  }

  if (user && token) {
    return (
      <>
        <div className="satellites-control-action" style={{ justifyContent: 'space-between', marginBottom: '12px' }}>
          <p className="hint">Пользователь: <strong>{user}</strong></p>
          <button className="page-action-btn page-action-btn--secondary" type="button" onClick={logout}>Выйти</button>
        </div>
        <EquipmentAccountingTable user={user} />
      </>
    )
  }

  return (
    <main>
      <section className="page-section">
        <div className="page-header"><h2>Учет оборудования</h2></div>
        {token ? (
          sessionError ? (
            <>
              <p className="hint hint--error" role="alert">Не удалось проверить сессию: {sessionError}</p>
              <button className="page-action-btn page-action-btn--secondary" type="button" onClick={() => setRetry((value) => value + 1)}>Повторить</button>
              <button className="page-action-btn page-action-btn--secondary" type="button" onClick={logout}>Выйти</button>
            </>
          ) : <p className="hint">Проверка сессии...</p>
        ) : (
          <SatelliteAuthForm
            username={username}
            password={password}
            loading={loading}
            error={error}
            onSelectUser={(selected) => {
              setUsername(selected)
              setPassword('')
              setError(null)
            }}
            onPasswordChange={setPassword}
            onSubmit={handleSubmit}
          />
        )}
      </section>
    </main>
  )
}
