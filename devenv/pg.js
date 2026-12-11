/**
 * pg.js — запускает встроенный (embedded) PostgreSQL на порту 5433.
 * Системный PostgreSQL в этом окружении не установлен, поэтому используем
 * npm-пакет embedded-postgres: он скачивает готовые бинарники и поднимает
 * полноценный сервер PostgreSQL из папки devenv/.pgdata.
 *
 * ВАЖНО: этот процесс нужно держать запущенным (см. start.sh) — пока он жив,
 * postgres доступен. Остановка процесса = остановка БД.
 */
import EmbeddedPostgres from 'embedded-postgres';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.PGDATA_DIR || path.join(__dirname, '.pgdata');
const port = Number(process.env.PGPORT || 5433);

const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'postgres',
  password: 'postgres',
  port,
  persistent: true,
});

if (!fs.existsSync(path.join(dataDir, 'PG_VERSION'))) {
  console.log('[pg] первая инициализация кластера в', dataDir);
  await pg.initialise();
}

await pg.start();
console.log('[pg] PostgreSQL запущен на 127.0.0.1:' + port);

try {
  await pg.createDatabase('thousand');
  console.log('[pg] создана база "thousand"');
} catch (e) {
  // База уже существует — это нормально.
  console.log('[pg] база "thousand" уже существует');
}

// Держим процесс живым, пока его не остановят.
setInterval(() => {}, 1 << 30);
