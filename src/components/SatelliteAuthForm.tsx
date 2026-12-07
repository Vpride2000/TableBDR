import type { FormEvent } from 'react'

const USERS = ['ADM', 'ВГГФ', 'СГГФ', 'ТГГФ', 'ОГГФ'] as const

type Props = {
  username: string
  password: string
  loading: boolean
  error: string | null
  onSelectUser: (user: string) => void
  onPasswordChange: (password: string) => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
}

export default function SatelliteAuthForm({ username, password, loading, error, onSelectUser, onPasswordChange, onSubmit }: Props) {
  return (
    <div className="satellites-table-card" style={{ maxWidth: '420px' }}>
      <h3 className="satellites-subtitle">Авторизация</h3>
      <form className="invest-popup-grid" onSubmit={onSubmit}>
        <div>
          <span className="hint">Пользователь</span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '8px' }}>
            {USERS.map((user) => (
              <button
                key={user}
                type="button"
                className={user === username ? 'page-action-btn page-action-btn--success' : 'page-action-btn page-action-btn--secondary'}
                onClick={() => onSelectUser(user)}
              >
                {user === 'ADM' ? 'АДМ' : user}
              </button>
            ))}
          </div>
        </div>
        {username && (
          <label className="invest-popup-field">
            <span>Пароль ({username === 'ADM' ? 'АДМ' : username})</span>
            <input type="password" value={password} onChange={(event) => onPasswordChange(event.target.value)} placeholder="Введите пароль" />
          </label>
        )}
        {error && <p className="hint hint--error" role="alert">Ошибка: {error}</p>}
        <div>
          <button className="page-action-btn page-action-btn--success" type="submit" disabled={loading || !username || !password}>
            {loading ? 'Проверка...' : 'Войти'}
          </button>
        </div>
      </form>
    </div>
  )
}
