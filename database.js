const sqlite3 = require('sqlite3').verbose();

// Создаем или подключаемся к базе данных
const db = new sqlite3.Database('./database.db');

// Создаем таблицы
db.serialize(() => {
    db.run(`
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE,
            password TEXT,
            registration_date TEXT DEFAULT (datetime('now')),
            profile_picture TEXT
        )
    `);
});

module.exports = db;