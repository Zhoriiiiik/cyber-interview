// database.js
const { createClient } = require('@libsql/client');

// Подключение к Turso
const db = createClient({
    url: process.env.TURSO_DATABASE_URL,
    authToken: process.env.TURSO_AUTH_TOKEN,
});

// Создаем таблицу, если её нет
(async () => {
    try {
        await db.execute(`
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT UNIQUE NOT NULL,
                password TEXT NOT NULL,
                registration_date DATETIME DEFAULT CURRENT_TIMESTAMP,
                profile_picture TEXT
            )
        `);
        console.log('✅ База данных Turso подключена и готова.');
    } catch (e) {
        console.error('❌ Ошибка инициализации Turso:', e);
    }
})();

// Экспортируем обертку, которая имитирует старый sqlite3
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