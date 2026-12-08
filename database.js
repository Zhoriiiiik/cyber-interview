// database.js
const { createClient } = require('@libsql/client');

// Подключение к Turso
const db = createClient({
    url: process.env.TURSO_DATABASE_URL,
    authToken: process.env.TURSO_AUTH_TOKEN,
});

// Создаем таблицы, если их нет
(async () => {
    try {
        // 1. Таблица пользователей (добавлена колонка email)
        await db.execute(`
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT UNIQUE NOT NULL,
                email TEXT,
                password TEXT NOT NULL,
                registration_date DATETIME DEFAULT CURRENT_TIMESTAMP,
                profile_picture TEXT,
                xp INTEGER DEFAULT 0
            )
        `);

        // Добавляем колонки, если их нет (для уже существующих баз данных)
        try {
            await db.execute(`ALTER TABLE users ADD COLUMN xp INTEGER DEFAULT 0`);
        } catch (e) {}

        try {
            await db.execute(`ALTER TABLE users ADD COLUMN email TEXT`);
            console.log('✅ Колонка email добавлена в таблицу users.');
        } catch (e) {
            // Игнорируем, если колонка уже есть
        }

        // 2. Таблица сессий
        await db.execute(`
            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY,
                user_id INTEGER,
                expires INTEGER
            )
        `);

        // 3. Таблица прогресса
        await db.execute(`
            CREATE TABLE IF NOT EXISTS user_progress (
                user_id INTEGER PRIMARY KEY,
                data TEXT
            )
        `);

        // 4. Таблица достижений
        await db.execute(`
            CREATE TABLE IF NOT EXISTS user_achievements (
                user_id INTEGER PRIMARY KEY,
                data TEXT
            )
        `);

        // 5. ⭐ Таблица токенов для сброса пароля
        await db.execute(`
            CREATE TABLE IF NOT EXISTS password_resets (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                token TEXT UNIQUE NOT NULL,
                expires INTEGER NOT NULL,
                used INTEGER DEFAULT 0
            )
        `);

        // 6. ⭐ УНИКАЛЬНЫЙ ИНДЕКС НА EMAIL (без учёта регистра)
        //    Гарантирует: один email = один аккаунт.
        //    WHERE email IS NOT NULL — старые пользователи без email не мешают.
        try {
            await db.execute(`
                CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique
                ON users(LOWER(email)) WHERE email IS NOT NULL
            `);
            console.log('✅ Уникальный индекс на email установлен.');
        } catch (e) {
            console.warn('⚠️ Не удалось создать уникальный индекс на email (возможно, в БД уже есть дубликаты):', e.message);
        }

        console.log('✅ База данных Turso подключена. Все таблицы готовы.');
    } catch (e) {
        console.error('❌ Ошибка инициализации Turso:', e);
    }
})();

// Экспортируем обертку, которая имитирует старый sqlite3 (чтобы не переписывать server.js)
module.exports = {
    run: (sql, params, callback) => {
        db.execute({ sql, args: params || [] })
            .then(result => {
                if (callback) callback.call({
                    lastID: Number(result.lastInsertRowid),
                    changes: result.rowsAffected
                }, null);
            })
            .catch(err => {
                if (callback) callback(err);
            });
    },
    get: (sql, params, callback) => {
        db.execute({ sql, args: params || [] })
            .then(result => {
                if (callback) callback(null, result.rows[0] || null);
            })
            .catch(err => {
                if (callback) callback(err);
            });
    },
    all: (sql, params, callback) => {
        db.execute({ sql, args: params || [] })
            .then(result => {
                if (callback) callback(null, result.rows);
            })
            .catch(err => {
                if (callback) callback(err);
            });
    }
};