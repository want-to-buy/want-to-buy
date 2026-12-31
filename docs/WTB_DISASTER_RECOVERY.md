# WTB_DISASTER_RECOVERY.md

# Аварийное восстановление проекта «Хочу купить»

**Версия:** 1.0.1 (проверенная редакция)  
**Дата:** 27.12.2026  
**Статус:** Подготовлен, полное восстановление на чистом VPS ещё не испытано.

## 1. Исходная конфигурация

| Компонент       | Версия                     |
| --------------- | -------------------------- |
| ОС              | Ubuntu 26.04.1 LTS         |
| Node.js         | 22.24.0                    |
| npm             | 10.9.9                     |
| PostgreSQL      | 18.7                       |
| Nginx           | 1.28.3                     |
| Backend         | Node.js + Express + Prisma |
| Frontend        | React + Vite               |
| База данных     | want_to_buy                |
| PostgreSQL user | wtb_user                   |
| API             | 127.0.0.1:3001             |

## 2. Комплект восстановления

Резервное хранилище: `D:\WTB_Recovery`

Содержимое:

- GPG-ключ восстановления.
- SSH-ключ администратора.
- Зашифрованный архив конфигурации сервера.
- Резервная копия PostgreSQL.

GPG fingerprint:

`E5C52E5376BEACC667CC75090AF0BC5FD733C68C`

Не публиковать приватные ключи, парольные фразы и содержимое `.env`.

## 3. Подготовка нового VPS

```bash
apt update
apt upgrade -y
apt install -y curl wget git gnupg tar gzip ca-certificates build-essential unzip
```

Проверка:

```bash
lsb_release -a
uname -a
```

Контрольная точка:

- [ ] SSH доступен.
- [ ] ОС загружается.
- [ ] Пакеты устанавливаются.

## 4. Восстановление пользователей и SSH

```bash
adduser deploy
usermod -aG sudo deploy
adduser wtbadmin
```

Подготовить SSH:

```bash
install -d -m 700 -o wtbadmin -g wtbadmin /home/wtbadmin/.ssh
```

Добавить публичный ключ в `/home/wtbadmin/.ssh/authorized_keys`.

```bash
chown -R wtbadmin:wtbadmin /home/wtbadmin/.ssh
chmod 700 /home/wtbadmin/.ssh
chmod 600 /home/wtbadmin/.ssh/authorized_keys
sshd -t
```

Проверить настройки:

```bash
sshd -T | grep -E '^(permitrootlogin|passwordauthentication|pubkeyauthentication|authenticationmethods)'
```

Не закрывать текущую SSH-сессию до проверки нового подключения и sudo.

Контрольная точка:

- [ ] SSH по ключу работает.
- [ ] sudo работает.
- [ ] `sshd -t` проходит.

## 5. Восстановление архива безопасности

```bash
install -d -m 700 /root/wtb-recovery-gnupg
```

Импорт ключа:

```bash
gpg --homedir /root/wtb-recovery-gnupg --import /path/to/wtb-backup-secret.asc
```

Проверить fingerprint:

```bash
gpg --homedir /root/wtb-recovery-gnupg --list-secret-keys --fingerprint
```

Перейти в каталог, куда скопированы `wtb-security.tar.gz.gpg` и `SHA256SUMS`, затем проверить контрольную сумму и расшифровать архив:

```bash
cd /path/to/security-backup
sha256sum -c SHA256SUMS
gpg --homedir /root/wtb-recovery-gnupg --output /root/wtb-security.tar.gz --decrypt wtb-security.tar.gz.gpg
```

Проверить архив и распаковать его только во временный каталог. Не распаковывать сразу в корень работающей системы:

```bash
tar -tzf /root/wtb-security.tar.gz
install -d -m 700 /root/wtb-security-staging
tar -xzf /root/wtb-security.tar.gz -C /root/wtb-security-staging
```

В архиве пути начинаются с `etc/` и `home/`. Сначала изучить содержимое. Конфигурации SSH, sudoers, Nginx и UFW переносить выборочно после проверки; для sudoers использовать `visudo -cf`, для SSH — `sshd -t`, для Nginx — `nginx -t`. Не перезаписывать конфигурацию целиком без проверки.

Пример восстановления секретного файла приложения после клонирования репозитория:

```bash
install -o deploy -g deploy -m 600 \\
  /root/wtb-security-staging/home/deploy/want-to-buy/server/.env \\
  /home/deploy/want-to-buy/server/.env
```

Контрольная точка:

- [ ] GPG fingerprint совпадает.
- [ ] SHA-256 совпадает.
- [ ] Архив расшифровывается.
- [ ] TAR читается.

## 6. Восстановление PostgreSQL

Установить PostgreSQL:

```bash
apt install -y postgresql-18 postgresql-client-18
```

Проверить:

```bash
systemctl status postgresql --no-pager
psql --version
pg_restore --version
```

Создать роль и базу:

```bash
sudo -u postgres psql
```

Внутри psql:

```sql
CREATE ROLE wtb_user LOGIN;
\password wtb_user
CREATE DATABASE want_to_buy OWNER wtb_user;
\q
```

Создать отдельный каталог и извлечь в него полученный с резервного хранилища архив базы:

```bash
install -d -m 700 /root/wtb-db-staging
tar -xf /path/to/backup-20261227T102027Z.tar -C /root/wtb-db-staging
cd /root/wtb-db-staging
```

Проверить зашифрованный дамп и расшифровать его:

```bash
sha256sum -c SHA256SUMS.encrypted
gpg --homedir /root/wtb-recovery-gnupg --output want_to_buy.dump --decrypt want_to_buy.dump.gpg
```

Проверить исходный дамп:

```bash
sha256sum -c SHA256SUMS
pg_restore --list want_to_buy.dump
```

Важно: в исходной конфигурации каталоги резервных копий закрыты для пользователя `postgres`. Поэтому перед проверкой и восстановлением скопировать дамп в отдельный каталог, доступный только PostgreSQL:

```bash
install -d -o postgres -g postgres -m 700 /var/tmp/wtb-restore
install -o postgres -g postgres -m 600 want_to_buy.dump /var/tmp/wtb-restore/want_to_buy.dump
sudo -u postgres pg_restore --list /var/tmp/wtb-restore/want_to_buy.dump
```

Восстановить:

```bash
sudo -u postgres pg_restore --exit-on-error --no-owner --no-privileges -d want_to_buy /var/tmp/wtb-restore/want_to_buy.dump
```

Предоставить права:

```bash
sudo -u postgres psql -X -d want_to_buy <<'SQL'
GRANT CONNECT ON DATABASE want_to_buy TO wtb_user;
GRANT USAGE, CREATE ON SCHEMA public TO wtb_user;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO wtb_user;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO wtb_user;
SQL
```

Проверить таблицы:

```bash
sudo -u postgres psql -X -d want_to_buy -c '\dt'
```

Проверить количество записей:

```bash
sudo -u postgres psql -X -d want_to_buy -c "
SELECT 'User', COUNT(*) FROM \"User\"
UNION ALL
SELECT 'Ad', COUNT(*) FROM \"Ad\"
UNION ALL
SELECT 'Review', COUNT(*) FROM \"Review\"
UNION ALL
SELECT 'Notification', COUNT(*) FROM \"Notification\";
"
```

Ожидаемые значения для резервной копии от 27.12.2026:

| Таблица      | Записей |
| ------------ | ------: |
| User         |       2 |
| Ad           |       7 |
| Review       |       0 |
| Notification |       2 |

Контрольная точка:

- [ ] База создана.
- [ ] Дамп восстановлен.
- [ ] Таблицы присутствуют.
- [ ] Количество записей совпадает.
- [ ] Пользователь приложения имеет необходимые права.

## 7. Восстановление приложения

Получить проверенную версию проекта из GitHub:

```bash
sudo -u deploy git clone https://github.com/want-to-buy/want-to-buy.git /home/deploy/want-to-buy
```

Проверить:

```bash
cd /home/deploy/want-to-buy
git branch -a
git log -5 --oneline
```

Выбрать проверенный коммит, соответствующий резервной копии.

Установить Node.js 22.x из проверенного источника (на исходном сервере использовались Node.js 22.24.0 и npm 10.9.9). Проверить фактические версии:

```bash
node --version
npm --version
```

Установить зависимости:

```bash
cd /home/deploy/want-to-buy
sudo -u deploy npm ci
```

Backend:

```bash
cd /home/deploy/want-to-buy/server
sudo -u deploy npm ci
```

Восстановить `.env` из временно распакованного security-архива и проверить его права. Перед запуском Prisma убедиться, что `DATABASE_URL` указывает на восстановленную базу и что файл не выводится в терминал:

```bash
install -o deploy -g deploy -m 600 \\
  /root/wtb-security-staging/home/deploy/want-to-buy/server/.env \\
  /home/deploy/want-to-buy/server/.env
```

Prisma:

```bash
cd /home/deploy/want-to-buy/server
sudo -u deploy npx prisma generate
```

Сборка frontend и backend:

```bash
cd /home/deploy/want-to-buy
sudo -u deploy npm run build
cd /home/deploy/want-to-buy/server
sudo -u deploy npm run build
```

Проверить результат: `dist/` backend должен содержать `index.js`, а frontend build должен завершиться без ошибок.

Не выполнять разрушительные миграции и команды сброса базы.

Контрольная точка:

- [ ] Код восстановлен.
- [ ] Версия проверена.
- [ ] Зависимости установлены.
- [ ] Prisma Client сгенерирован.
- [ ] `.env` восстановлен.
- [ ] Сборка успешна.

## 8. Восстановление PM2

Перед запуском проверить `ecosystem.config.cjs` и пути в нём. Сначала проверить, не существует ли уже процесс `wtb-api`.

Запустить приложение из сохранённого ecosystem-файла (он присутствует в security-архиве; перед запуском проверить его содержимое и пути):

```bash
install -o deploy -g deploy -m 644 \\
  /root/wtb-security-staging/home/deploy/want-to-buy/server/ecosystem.config.cjs \\
  /home/deploy/want-to-buy/server/ecosystem.config.cjs
cd /home/deploy/want-to-buy/server
sudo -u deploy env PM2_HOME=/home/deploy/.pm2 pm2 start ecosystem.config.cjs
sudo -u deploy env PM2_HOME=/home/deploy/.pm2 pm2 status
```

Если процесс уже существует, не запускать второй экземпляр: сначала проверить `pm2 status`, затем при необходимости выполнить `pm2 restart wtb-api`.

Проверить логи:

```bash
sudo -u deploy env PM2_HOME=/home/deploy/.pm2 pm2 logs wtb-api --lines 50
```

После успешного запуска:

```bash
sudo -u deploy env PM2_HOME=/home/deploy/.pm2 pm2 save
```

Контрольная точка:

- [ ] wtb-api online.
- [ ] Нет циклических перезапусков.
- [ ] Подключение к PostgreSQL работает.
- [ ] Переменные окружения загружены.
- [ ] Автозапуск проверен.

## 9. Восстановление Nginx и UFW

Установить:

```bash
apt install -y nginx
```

Восстановить конфигурацию сайта.

Проверить:

```bash
nginx -t
systemctl status nginx --no-pager
```

Настроить UFW:

```bash
ufw allow OpenSSH
ufw allow 'Nginx Full'
ufw status verbose
```

Не открывать внешние порты 3001 и 5432.

Проверить, что:

- API слушает 127.0.0.1:3001.
- PostgreSQL доступен только локально.
- Nginx принимает внешний HTTP-трафик.

Контрольная точка:

- [ ] nginx -t проходит.
- [ ] Nginx работает.
- [ ] UFW настроен.
- [ ] API и PostgreSQL не доступны напрямую извне.

## 10. Проверка сервиса

Проверить API:

```bash
curl -fsS http://127.0.0.1:3001/api/health
```

Ожидаемый ответ:

```json
{ "status": "ok", "message": "API is running" }
```

Проверить Nginx:

```bash
curl -i http://127.0.0.1/api/health
```

Проверить порты:

```bash
ss -lntp
```

Проверить службы:

```bash
systemctl status nginx --no-pager
systemctl status postgresql --no-pager
systemctl status pm2-deploy.service --no-pager
```

Функциональные тесты:

- [ ] Регистрация.
- [ ] Авторизация.
- [ ] Получение объявлений.
- [ ] Публикация тестового объявления.
- [ ] Уведомления.
- [ ] Загрузка frontend.

## 11. Проверка резервного копирования

```bash
systemctl status wtb-backup.timer --no-pager
systemctl status wtb-backup.service --no-pager
```

Запустить резервирование:

```bash
systemctl start wtb-backup.service
```

Проверить журнал:

```bash
journalctl -u wtb-backup.service -n 40 --no-pager
```

Проверить:

- [ ] PostgreSQL dump создан.
- [ ] SHA-256 проверен.
- [ ] GPG-шифрование успешно.
- [ ] Экспорт завершён.
- [ ] Новая копия скачана на компьютер.
- [ ] Копия на Smartbuy проверена.

## 12. Запрещённые действия

Без отдельного согласования запрещено:

1. Удалять исходную базу PostgreSQL.
2. Восстанавливать поверх действующей базы без отдельного плана.
3. Выполнять `prisma migrate reset`.
4. Удалять старые резервные копии до проверки новых.
5. Открывать PostgreSQL в публичный интернет.
6. Публиковать `.env`, JWT_SECRET и DATABASE_URL.
7. Передавать приватные SSH/GPG-ключи.
8. Отключать SSH до проверки альтернативного доступа.
9. Восстанавливать sudoers без `visudo -cf`.
10. Перезаписывать рабочую конфигурацию Nginx без `nginx -t`.

## 13. Итоговый чек-лист

| №   | Проверка                       | Статус |
| --- | ------------------------------ | ------ |
| 1   | Новый VPS подготовлен          | ☐      |
| 2   | SSH восстановлен               | ☐      |
| 3   | sudo проверен                  | ☐      |
| 4   | GPG-ключ проверен              | ☐      |
| 5   | Архив безопасности расшифрован | ☐      |
| 6   | PostgreSQL установлен          | ☐      |
| 7   | База восстановлена             | ☐      |
| 8   | Записи сверены                 | ☐      |
| 9   | Код восстановлен               | ☐      |
| 10  | Node.js установлен             | ☐      |
| 11  | PM2 запущен                    | ☐      |
| 12  | Nginx настроен                 | ☐      |
| 13  | UFW проверен                   | ☐      |
| 14  | API работает                   | ☐      |
| 15  | Frontend работает              | ☐      |
| 16  | Авторизация проверена          | ☐      |
| 17  | Резервирование работает        | ☐      |
| 18  | Новая копия проверена          | ☐      |

## 14. Критерий завершения

Аварийное восстановление считается завершённым, когда:

- Сайт открывается.
- API отвечает.
- PostgreSQL работает.
- Данные сохранены.
- Авторизация работает.
- PM2 и Nginx запускаются автоматически.
- SSH и sudo доступны.
- Резервное копирование функционирует.
- Новая резервная копия проверена.

**Владелец проекта:** Александр.

**Техническое сопровождение:** ChatGPT.

При критической ошибке остановить восстановление, сохранить журналы и не переходить к следующему этапу до выяснения причины.

## 15. История изменений

| Версия | Дата       | Изменение                                                                                                   |
| ------ | ---------- | ----------------------------------------------------------------------------------------------------------- |
| 1.0    | 27.12.2026 | Первичная инструкция                                                                                        |
| 1.0.1  | 27.12.2026 | Исправлена ошибка оформления; уточнены восстановление архива, права доступа PostgreSQL, сборка и запуск PM2 |
