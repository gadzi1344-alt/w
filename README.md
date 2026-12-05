# Wave — тёмный музыкальный плеер (Yandex Music API) на VPS

```
wave-player/
├── server.js               # Node.js-сервер: раздаёт public/ и обслуживает /api/*
├── public/                 # интерфейс (index.html, PWA, иконки)
├── functions/api/          # серверная логика: поиск/стрим, аккаунты, подборки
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
sudo -u wave nano .env        # YAM_TOKEN, ADMIN_CODE (длинный секретный код)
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

## Админ-аккаунт

Откройте сайт → кнопка профиля справа сверху → «Регистрация» → имя **bibnaq**.
Появится поле «Админ-код» — введите `ADMIN_CODE` из `.env`. Без кода это имя занять нельзя.
После входа в профиле появится «Админ-панель» (подборки и плейлисты для всех слушателей).
Имя админа меняется переменной `ADMIN_USER`.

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
