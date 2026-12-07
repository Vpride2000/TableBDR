export async function authenticateSatelliteUser(username: string, password: string): Promise<{ user: string; token: string }> {
  const response = await fetch('/api/satellites/auth', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  })
  if (!response.ok) {
    const payload = await response.json().catch(() => ({})) as { error?: string }
    throw new Error(payload.error || 'Ошибка авторизации')
  }
  const payload: unknown = await response.json()
  if (!payload || typeof payload !== 'object' || !('user' in payload) || !('token' in payload)
    || typeof payload.user !== 'string' || !payload.user || typeof payload.token !== 'string' || !payload.token) {
    throw new Error('Сервер вернул некорректные данные авторизации')
  }
  return { user: payload.user, token: payload.token }
}
