// database.js
const { createClient } = require('@libsql/client');
require('dotenv').config(); // если используете dotenv локально

// Подключение к Turso
const db = createClient({
    url: process.env.TURSO_DATABASE_URL,
    authToken: process.env.TURSO_AUTH_TOKEN,
});

// Создаем таблицу, если её нет (для новой базы)
async function initDb() {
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
}

initDb();

module.exports = db;