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
        // 1. Таблица пользователей
        await db.execute(`
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT UNIQUE NOT NULL,
                password TEXT NOT NULL,
                registration_date DATETIME DEFAULT CURRENT_TIMESTAMP,
                profile_picture TEXT
            )
        `);

        // Добавляем колонку xp для таблицы лидеров (если её ещё нет)
        try {
            await db.execute(`ALTER TABLE users ADD COLUMN xp INTEGER DEFAULT 0`);
            console.log('✅ Колонка xp добавлена в таблицу users.');
        } catch (e) {
            // Если колонка уже существует, база данных выдаст ошибку, 
            // мы её просто игнорируем, так как всё уже настроено.
        }

        // 2. Таблица сессий (чтобы сессии не слетали при перезапуске Render)
        await db.execute(`
            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY,
                user_id INTEGER,
                expires INTEGER
            )
        `);

        // 3. Таблица прогресса (XP, история ответов, ранги)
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