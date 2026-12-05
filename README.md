# Wave — тёмный музыкальный плеер (Yandex Music API) на VPS

```
wave-player/
├── server.js               # Node.js-сервер: раздаёт public/ и обслуживает /api/*
├── bot.js                  # Telegram-бот (кнопка «Открыть Wave»), запускается вместе с сервером
├── public/                 # интерфейс (index.html, PWA, иконки)
├── functions/api/          # серверная логика: поиск/стрим, аккаунты, подборки, синхронизация, статистика
├── functions/lib/          # общая схема БД (db.js) и сборщик статистики (stats.js)
├── deploy/                 # wave.service (systemd) и nginx.conf
├── .env.example            # настройки
└── data/                   # SQLite-база (создаётся сама)
```

Нужно: VPS с Ubuntu/Debian, **Node.js 20.6+**, домен (для HTTPS).

## Установка

```bash
# Node.js 22 (если ещё нет) и инструменты сборки для better-sqlite3
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs build-essential nginx

# Код
sudo useradd -r -m -d /opt/wave -s /usr/sbin/nologin wave
# загрузите папку проекта в /opt/wave (scp / git clone), затем:
cd /opt/wave && sudo -u wave npm install --omit=dev

# Настройки
sudo -u wave cp .env.example .env
sudo -u wave nano .env        # YAM_TOKEN и настройки Telegram (см. раздел ниже)
sudo chmod 600 .env
```

## Запуск как сервис

```bash
sudo cp deploy/wave.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now wave
sudo systemctl status wave         # логи: journalctl -u wave -f
```

## nginx + HTTPS

```bash
sudo cp deploy/nginx.conf /etc/nginx/sites-available/wave   # поправьте server_name
sudo ln -s /etc/nginx/sites-available/wave /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d wave.example.com
```

Порт 3000 наружу открывать не нужно: сервер слушает только `127.0.0.1`, снаружи доступен nginx (80/443).

## Telegram: бот, Mini App и вход

Регистрации и паролей нет: аккаунт создаётся автоматически при входе через Telegram, имя и аватарка берутся из Telegram.

1. В Telegram откройте **@BotFather** → `/newbot` → задайте имя и username (например, `wave_music_bot`). Скопируйте **токен**.
2. В `/opt/wave/.env` заполните `TG_BOT_TOKEN`, `TG_BOT_USERNAME` (без @), `PUBLIC_URL` (ваш адрес с `https://`) и `ADMIN_TG` (username админа, по умолчанию `bibnaq`).
3. `systemctl restart wave`. Бот сам поставит кнопку меню **Wave** и будет отвечать кнопкой «Открыть Wave» на любое сообщение.
4. Чтобы вход работал и из обычного браузера: @BotFather → `/setdomain` → выберите бота → введите домен сайта (без https://).
5. Откройте бота в Telegram, нажмите «Открыть Wave» — вы уже вошли.

Админ: пользователь, чей Telegram-username (или числовой id) указан в `ADMIN_TG`. Id можно узнать у бота @userinfobot.
Сайт должен открываться по **HTTPS** (Mini App не работает без него).

Если сервер не достаёт до api.telegram.org, бот не ответит на сообщения, но вход в Mini App продолжит работать: подпись Telegram проверяется локально.

## Синхронизация и статистика

- Избранное, плейлисты и недавнее сохраняются на сервере по аккаунту Telegram, поэтому браузер и Mini App видят одни данные. Конфликты решаются по времени изменения, старая версия не затирает новую.
- Админ-панель (кнопка «Админ-панель» в профиле) показывает статистику: регистрации за 24 часа, неделю и месяц, график за 30 дней, активных пользователей и топ слушателей.
- Команда `/stats` в боте доступна только администраторам (`ADMIN_TG`) и присылает ту же статистику с анимацией.

## Обновление и резервная копия

- Обновление: заменить файлы, `npm install --omit=dev`, `sudo systemctl restart wave`.
- Вся база — один файл `data/wave.db`. Бэкап: `sqlite3 data/wave.db ".backup /root/wave-backup.db"` или просто копия файла при остановленном сервисе.

## Локальный запуск

```bash
npm install
cp .env.example .env   # заполните
npm start              # http://127.0.0.1:3000
```

## Получение токена

Токен получают через OAuth Яндекса (сторонние утилиты «yandex music token» или страница
авторизации Яндекса). Никогда не публикуйте токен в коде и репозитории (`.env` в `.gitignore`).

## Важно

- Эндпоинты Яндекс Музыки неофициальные и могут измениться без предупреждения.
  Если VPS находится вне РФ/СНГ, запросы к API могут отклоняться — проверьте поиск после деплоя.
- Использование должно соответствовать условиям Яндекс Музыки и авторским правам.
  Подходит для личных экспериментов и учёбы, а не для коммерческого распространения музыки.
- Пароли хранятся в виде PBKDF2-хэша, вход ограничен 10 попытками за 10 минут с одного IP.
