import type { Express } from 'express';

export function registerCurrentUserRoute(app: Express, trustLocalProxy: boolean): void {
  app.get('/api/current-user', (req, res): void => {
    res.setHeader('Cache-Control', 'no-store');
    res.removeHeader('Access-Control-Allow-Origin');
    res.removeHeader('Access-Control-Allow-Credentials');

    if (!trustLocalProxy) {
      res.status(503).json({ error: 'Определение пользователя не настроено' });
      return;
    }

    const user = req.get('X-Authenticated-User');
    if (!user) {
      res.status(401).json({ error: 'Пользователь не определён' });
      return;
    }
    if (user.length > 256 || /[\s,;\\]/.test(user)
      || Array.from(user).some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) {
      console.error('Invalid authenticated user header from proxy');
      res.status(502).json({ error: 'Некорректный ответ прокси' });
      return;
    }

    res.json({ user });
  });
}
