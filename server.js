// Node.js 22+: node --env-file=.env server.js
const express = require('express');
const crypto = require('node:crypto');
const db = require('./database');
const bcrypt = require('bcrypt');
const path = require('path');
const multer = require('multer');
const axios = require('axios');
const FormData = require('form-data');
const fs = require('fs');
const OpenAI = require('openai');
const nodemailer = require('nodemailer');

// ========== ИМПОРТ ПРОМТОВ И ЛЕКЦИЙ ==========
const { EVALUATE_SYSTEM_PROMPT, getExamPrompt } = require('./prompts');
const examTheory = require('./exam-theory');

// ========== ХЕЛПЕРЫ ВАЛИДАЦИИ ==========
// ⭐ Простая проверка формата email (без фанатизма, только базовая структура)
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const normalizeEmail = (s) => String(s || '').trim().toLowerCase();

// ========== НАСТРОЙКА ПОЧТЫ (GMAIL SMTP) ==========
const mailTransporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
        user: 'viktoriiazhorova.24@gmail.com',
        pass: process.env.GMAIL_APP_PASSWORD
    }
});

// ========== LLM-КЛИЕНТ (Groq + OpenAI GPT-OSS 120B) ==========
const GROQ_API_KEY = process.env.GROQ_API_KEY;
if (!GROQ_API_KEY) { console.error('Укажите GROQ_API_KEY в окружении или .env'); process.exit(1); }
const GROQ_MODEL = 'openai/gpt-oss-120b';
const GROQ_WHISPER_MODEL = 'whisper-large-v3';

const aiClient = new OpenAI({
    apiKey: GROQ_API_KEY,
    baseURL: 'https://api.groq.com/openai/v1',
    timeout: 60000,
    maxRetries: 1,
});

const app = express();
app.set('trust proxy', 1);
const port = Number(process.env.PORT || 3000);
const saltRounds = 10;

app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));

const limits = new Map();
const SESSION_MS = 8 * 60 * 60 * 1000;
const secureCookie = process.env.COOKIE_SECURE === 'true' ? '; Secure' : '';

function tokenOf(req) {
    return (req.headers.cookie || '').match(/(?:^|;\s*)cyber_session=([a-f0-9]{64})(?:;|$)/)?.[1];
}

function requireAuth(req, res, next) {
    const token = tokenOf(req);
    if (!token) {
        return res.status(401).json({ error: 'Войдите в систему снова', message: 'Войдите в систему снова' });
    }

    db.get('SELECT user_id, expires FROM sessions WHERE token = ?', [token], (err, session) => {
        if (err) {
            console.error('Ошибка проверки сессии в БД:', err);
            return res.status(500).json({ error: 'Внутренняя ошибка сервера' });
        }
        if (!session || session.expires <= Date.now()) {
            if (session) db.run('DELETE FROM sessions WHERE token = ?', [token]);
            return res.status(401).json({ error: 'Войдите в систему снова', message: 'Сессия истекла' });
        }
        req.userId = session.user_id;
        next();
    });
}

function rateLimit(name, max, windowMs, byUser = false) {
    return (req, res, next) => {
        const key = `${name}:${byUser ? req.userId : req.ip}`;
        const now = Date.now();
        let entry = limits.get(key);
        if (!entry || entry.expires <= now) { entry = { count: 0, expires: now + windowMs }; limits.set(key, entry); }
        if (++entry.count > max) {
            res.set('Retry-After', String(Math.ceil((entry.expires - now) / 1000)));
            return res.status(429).json({ error: 'Слишком много запросов', message: 'Слишком много запросов. Попробуйте позже.' });
        }
        next();
    };
}

setInterval(() => {
    const now = Date.now();
    db.run('DELETE FROM sessions WHERE expires <= ?', [now]);
    for (const [key, value] of limits) if (value.expires <= now) limits.delete(key);
}, 60000).unref();

app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    const allowedOrigin = process.env.APP_ORIGIN || `${req.protocol}://${req.get('host')}`;
    if (origin && origin !== allowedOrigin) return res.status(403).json({ error: 'Недопустимый источник запроса' });
    next();
});

const upload = multer({ dest: path.join(__dirname, 'uploads'), limits: { fileSize: 20 * 1024 * 1024, files: 1, fields: 0, parts: 2 },
    fileFilter(req, file, cb) {
        const ext = path.extname(file.originalname || '').toLowerCase();
        const allowed = ['.webm','.ogg','.mp4','.m4a','.wav','.mp3','.flac','.opus'];
        if (!allowed.includes(ext) || !file.mimetype.startsWith('audio/')) {
            const err = new Error('Недопустимый формат аудио'); err.status = 415; return cb(err);
        }
        cb(null, true);
    }
});

const allowedFiles = ['index.html', 'styles.css', 'questions.js', 'quiz-bank.js', 'exam-hints.js', 'app.js'];

for (const file of allowedFiles) app.get('/' + file, (req, res) => res.sendFile(path.join(__dirname, file)));
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));

// ========== AI МАРШРУТЫ ==========

app.post('/api/transcribe', requireAuth, rateLimit('audio', 15, 600000, true), upload.single('audio'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: 'Аудиофайл не загружен' });
        }

        const audioPath = req.file.path;
        const originalName = req.file.originalname || '';
        const mimeToExt = {
            'audio/webm': '.webm', 'audio/ogg': '.ogg', 'audio/mp4': '.mp4',
            'audio/m4a': '.m4a', 'audio/wav': '.wav', 'audio/wave': '.wav',
            'audio/x-wav': '.wav', 'audio/mpeg': '.mp3', 'audio/flac': '.flac', 'audio/opus': '.opus'
        };
        const ext = path.extname(originalName).toLowerCase() || mimeToExt[req.file.mimetype] || '.webm';
        const filename = `answer${ext}`;
        const contentType = req.file.mimetype && req.file.mimetype.startsWith('audio/') ? req.file.mimetype : 'audio/webm';

        const formData = new FormData();
        formData.append('file', fs.createReadStream(audioPath), { filename, contentType });
        formData.append('model', GROQ_WHISPER_MODEL);
        formData.append('language', 'ru');
        formData.append('response_format', 'json');
        formData.append('temperature', '0');

        const groqResponse = await axios.post(
            'https://api.groq.com/openai/v1/audio/transcriptions',
            formData,
            {
                headers: { ...formData.getHeaders(), 'Authorization': `Bearer ${GROQ_API_KEY}` },
                maxBodyLength: Infinity, timeout: 120000
            }
        );

        try { fs.unlinkSync(audioPath); } catch (e) {}
        res.json({ text: groqResponse.data.text || '' });
    } catch (error) {
        console.error('Ошибка транскрибации (Groq):', error.response?.data || error.message);
        if (req.file && req.file.path) { try { fs.unlinkSync(req.file.path); } catch (e) {} }
        res.status(500).json({ error: 'Не удалось распознать речь' });
    }
});

app.post('/api/evaluate', requireAuth, rateLimit('evaluate', 30, 600000, true), async (req, res) => {
    const { question, answer } = req.body || {};
    if (typeof question !== 'string' || typeof answer !== 'string' || !question.trim() || !answer.trim() || question.length > 3000 || answer.length > 20000) {
        return res.status(400).json({ error: 'Вопрос и ответ обязательны' });
    }

    try {
        const lectureText = examTheory[question];
        let systemPrompt = EVALUATE_SYSTEM_PROMPT;

        if (lectureText) {
            systemPrompt = getExamPrompt(lectureText);
        }

        const completion = await aiClient.chat.completions.create({
            model: GROQ_MODEL,
            temperature: 0.1,
            max_completion_tokens: 4096,
            messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: JSON.stringify({ question, answer }) }
            ],
            response_format: { type: 'json_object' },
            ...(GROQ_MODEL.includes('gpt-oss') ? { include_reasoning: false } : {})
        });

        let parsed;
        try {
            parsed = JSON.parse(completion.choices[0].message.content);
        } catch (parseErr) {
            console.error('Не удалось распарсить JSON от LLM');
            throw new Error('Некорректный ответ модели');
        }

        if (!parsed || typeof parsed.score !== 'number' || !Number.isFinite(parsed.score) || typeof parsed.feedback !== 'string' || !parsed.feedback.trim() || !Array.isArray(parsed.strengths) || !Array.isArray(parsed.improvements)) throw new Error('Некорректная структура оценки');
        const score = Math.min(100, Math.max(0, Math.round(parsed.score)));
        const feedback = parsed.feedback;
        const strengths = parsed.strengths.filter(x => typeof x === 'string').slice(0, 8);
        const improvements = parsed.improvements.filter(x => typeof x === 'string').slice(0, 8);

        res.json({ score, feedback, strengths, improvements, keyTermsFound: [], detailedAnalysis: `Оценка выполнена моделью ${GROQ_MODEL}.` });
    } catch (error) {
        console.error('Ошибка оценки через LLM:', error.message || error);
        res.status(503).json({
            error: 'AI-анализ временно недоступен',
            feedback: 'AI-анализ временно недоступен (ошибка обращения к LLM). Попробуйте позже.',
            strengths: [], improvements: ['Повторите попытку через минуту'], keyTermsFound: [], detailedAnalysis: 'Анализ не выполнен из-за технической ошибки.'
        });
    }
});

// ========== СБРОС ПАРОЛЯ ==========

app.post('/api/forgot-password', rateLimit('forgot', 5, 600000), async (req, res) => {
    const { email } = req.body || {};
    if (typeof email !== 'string' || !email.trim()) {
        return res.status(400).json({ error: 'Email обязателен' });
    }
    // ⭐ Нормализуем email (trim + lowercase)
    const cleanEmail = normalizeEmail(email);

    // ⭐ LOWER(email) — поиск без учёта регистра
    db.get('SELECT id, username FROM users WHERE LOWER(email) = ?', [cleanEmail], async (err, user) => {
        if (err) return res.status(500).json({ error: 'Ошибка сервера' });

        // Всегда возвращаем 200, даже если email не найден (защита от перебора)
        if (!user) {
            return res.json({ message: 'Если такой email существует, письмо отправлено.' });
        }

        const token = crypto.randomBytes(32).toString('hex');
        const expires = Date.now() + 15 * 60 * 1000; // 15 минут

        db.run('DELETE FROM password_resets WHERE user_id = ?', [user.id], (delErr) => {
            if (delErr) return res.status(500).json({ error: 'Ошибка сервера' });

            db.run('INSERT INTO password_resets (user_id, token, expires) VALUES (?, ?, ?)', [user.id, token, expires], async (insertErr) => {
                if (insertErr) return res.status(500).json({ error: 'Ошибка сервера' });

                const baseUrl = process.env.APP_ORIGIN || 'https://cyber-interview.onrender.com';
                const resetLink = `${baseUrl}/#reset-password/${token}`;

                try {
                    await mailTransporter.sendMail({
                        from: '"CyberInterview AI" <viktoriiazhorova.24@gmail.com>',
                        to: cleanEmail,
                        subject: 'Сброс пароля',
                        html: `
                            <h2>Сброс пароля</h2>
                            <p>Вы запросили сброс пароля для пользователя <b>${user.username}</b>.</p>
                            <p>Перейдите по ссылке ниже, чтобы задать новый пароль. Ссылка действует 15 минут.</p>
                            <a href="${resetLink}" style="background:#7FA99B;color:white;padding:10px 20px;border-radius:8px;text-decoration:none;display:inline-block;margin-top:10px;">Сбросить пароль</a>
                            <p style="margin-top:20px;font-size:12px;color:#888;">Если вы не запрашивали сброс, просто проигнорируйте это письмо.</p>
                        `
                    });
                    res.json({ message: 'Если такой email существует, письмо отправлено.' });
                } catch (emailErr) {
                    console.error('Ошибка отправки email через Gmail:', emailErr);
                    res.status(500).json({ error: 'Не удалось отправить письмо' });
                }
            });
        });
    });
});

app.post('/api/reset-password', rateLimit('reset', 10, 600000), async (req, res) => {
    const { token, newPassword } = req.body || {};
    if (typeof token !== 'string' || !token || typeof newPassword !== 'string' || newPassword.length < 6) {
        return res.status(400).json({ error: 'Неверный токен или пароль слишком короткий' });
    }

    db.get('SELECT * FROM password_resets WHERE token = ? AND used = 0 AND expires > ?', [token, Date.now()], async (err, resetRecord) => {
        if (err) return res.status(500).json({ error: 'Ошибка сервера' });
        if (!resetRecord) {
            return res.status(400).json({ error: 'Токен недействителен или истёк' });
        }

        try {
            const hashedPassword = await bcrypt.hash(newPassword, saltRounds);

            db.run('UPDATE users SET password = ? WHERE id = ?', [hashedPassword, resetRecord.user_id], (updateErr) => {
                if (updateErr) return res.status(500).json({ error: 'Ошибка обновления пароля' });

                db.run('UPDATE password_resets SET used = 1 WHERE id = ?', [resetRecord.id], (markErr) => {
                    if (markErr) console.error('Ошибка маркировки токена:', markErr);
                    res.json({ message: 'Пароль успешно изменён. Войдите с новым паролем.' });
                });
            });
        } catch (hashErr) {
            res.status(500).json({ error: 'Ошибка сервера' });
        }
    });
});

// ========== ОСТАЛЬНЫЕ МАРШРУТЫ ==========

app.get('/api/health', (req, res) => {
    res.json({ status: 'OK', version: '4.8.0', llm: GROQ_MODEL, whisper: GROQ_WHISPER_MODEL, examTheoryLoaded: Object.keys(examTheory).length });
});

// Регистрация (email обязателен, валидируется, уникален)
app.post('/api/register', rateLimit('register', 10, 900000), async (req, res) => {
    const { username, email, password } = req.body || {};

    if (typeof username !== 'string' || !username.trim() || username.length > 80 ||
        typeof email !== 'string' || !email.trim() ||
        typeof password !== 'string' || !password || Buffer.byteLength(password, 'utf8') > 72) {
        return res.status(400).json({ message: 'Не указаны имя пользователя, email или пароль' });
    }
    if (password.length < 6) {
        return res.status(400).json({ message: 'Пароль должен содержать минимум 6 символов' });
    }
    // ⭐ Валидация email на сервере + нормализация
    const cleanEmail = normalizeEmail(email);
    if (!EMAIL_RE.test(cleanEmail)) {
        return res.status(400).json({ message: 'Некорректный email' });
    }

    try {
        const hashedPassword = await bcrypt.hash(password, saltRounds);
        db.run(
            'INSERT INTO users (username, email, password) VALUES (?, ?, ?)',
            [username.trim(), cleanEmail, hashedPassword],
            function (err) {
                if (err) {
                    const msg = String(err.message || '');
                    // ⭐ Разделяем ошибки username и email
                    if (msg.includes('users.email') || msg.includes('idx_users_email_unique')) {
                        return res.status(400).json({ message: 'Этот email уже зарегистрирован' });
                    }
                    if (msg.includes('users.username')) {
                        return res.status(400).json({ message: 'Пользователь с таким именем уже существует' });
                    }
                    if (msg.includes('UNIQUE constraint failed')) {
                        return res.status(400).json({ message: 'Пользователь с такими данными уже существует' });
                    }
                    console.error('Ошибка при регистрации:', err);
                    return res.status(500).json({ message: 'Ошибка при регистрации пользователя' });
                }
                res.status(201).json({ message: 'Пользователь успешно зарегистрирован', userId: this.lastID, username: username.trim() });
            }
        );
    } catch (error) {
        res.status(500).json({ message: 'Внутренняя ошибка сервера' });
    }
});

// Вход (по username ИЛИ email)
app.post('/api/login', rateLimit('login', 15, 900000), async (req, res) => {
    const { username, password } = req.body || {};

    if (typeof username !== 'string' || !username.trim() || username.length > 80 || typeof password !== 'string' || !password || Buffer.byteLength(password, 'utf8') > 72) {
        return res.status(400).json({ message: 'Не указаны имя пользователя или пароль' });
    }

    try {
        const identifier = String(username).trim();
        const identifierLower = identifier.toLowerCase();

        // ⭐ Один запрос: username совпал ИЛИ email совпал (без учёта регистра)
        db.get(
            'SELECT * FROM users WHERE username = ? OR LOWER(email) = ? LIMIT 1',
            [identifier, identifierLower],
            async (err, row) => {
                if (err) return res.status(500).json({ message: 'Внутренняя ошибка сервера' });
                if (!row) return res.status(401).json({ message: 'Неверное имя пользователя/email или пароль' });

                let passwordMatch;
                try { passwordMatch = await bcrypt.compare(password, row.password); }
                catch (e) { return res.status(500).json({ message: 'Ошибка проверки пароля' }); }
                if (!passwordMatch) return res.status(401).json({ message: 'Неверное имя пользователя/email или пароль' });

                const oldToken = tokenOf(req);
                if (oldToken) db.run('DELETE FROM sessions WHERE token = ?', [oldToken]);

                const token = crypto.randomBytes(32).toString('hex');

                db.run('INSERT INTO sessions (token, user_id, expires) VALUES (?, ?, ?)',
                    [token, row.id, Date.now() + SESSION_MS],
                    (insertErr) => {
                        if (insertErr) return res.status(500).json({ message: 'Ошибка сохранения сессии' });
                        res.set('Set-Cookie', `cyber_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${secureCookie}`);
                        res.json({ message: 'Вход выполнен успешно', userId: row.id, username: row.username, registrationDate: row.registration_date });
                    }
                );
            }
        );
    } catch (error) {
        res.status(500).json({ message: 'Внутренняя ошибка сервера' });
    }
});

app.post('/api/logout', (req, res) => {
    const token = tokenOf(req);
    if (token) db.run('DELETE FROM sessions WHERE token = ?', [token]);
    res.set('Set-Cookie', `cyber_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secureCookie}`);
    res.json({ message: 'Выход выполнен' });
});

app.get('/api/profile', requireAuth, (req, res) => {
    const userId = req.userId;
    if (req.query.userId !== undefined && String(req.query.userId) !== String(userId)) return res.status(403).json({ message: 'Доступ запрещён' });
    db.get('SELECT id, username, registration_date, profile_picture FROM users WHERE id = ?', [userId], (err, row) => {
        if (err) return res.status(500).json({ message: 'Внутренняя ошибка сервера' });
        if (!row) return res.status(404).json({ message: 'Пользователь не найден' });
        res.json(row);
    });
});

app.post('/api/profile/change-password', requireAuth, async (req, res) => {
    const { currentPassword, newPassword } = req.body || {};
    const userId = req.userId;
    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') return res.status(400).json({ message: 'Неверный формат данных' });
    if (newPassword.length < 6) return res.status(400).json({ message: 'Новый пароль должен содержать минимум 6 символов' });

    try {
        db.get('SELECT password FROM users WHERE id = ?', [userId], async (err, row) => {
            if (err) return res.status(500).json({ message: 'Ошибка сервера' });
            if (!row) return res.status(404).json({ message: 'Пользователь не найден' });

            const passwordMatch = await bcrypt.compare(currentPassword, row.password);
            if (!passwordMatch) return res.status(401).json({ message: 'Неверный текущий пароль' });

            const hashedNewPassword = await bcrypt.hash(newPassword, saltRounds);
            db.run('UPDATE users SET password = ? WHERE id = ?', [hashedNewPassword, userId], (updateErr) => {
                if (updateErr) return res.status(500).json({ message: 'Ошибка при сохранении пароля' });
                res.json({ message: 'Пароль успешно изменен' });
            });
        });
    } catch (error) {
        res.status(500).json({ message: 'Внутренняя ошибка сервера' });
    }
});

app.put('/api/profile/picture', requireAuth, (req, res) => {
    const { profilePicture, userId: requestedId } = req.body || {};
    const userId = req.userId;
    if (requestedId !== undefined && String(requestedId) !== String(userId)) return res.status(403).json({ message: 'Доступ запрещён' });
    if (typeof profilePicture !== 'string' || profilePicture.length > 1400000 || !/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(profilePicture)) return res.status(400).json({ message: 'Допустимо только изображение PNG, JPEG, WebP или GIF в base64' });
    if (!userId || !profilePicture) return res.status(400).json({ message: 'Не указаны ID пользователя или фотография профиля' });

    db.run('UPDATE users SET profile_picture = ? WHERE id = ?', [profilePicture, userId], function (err) {
        if (err) return res.status(500).json({ message: 'Ошибка при обновлении фотографии профиля' });
        if (this.changes === 0) return res.status(404).json({ message: 'Пользователь не найден' });
        res.json({ message: 'Фотография профиля успешно обновлена' });
    });
});

app.get('/api/progress', requireAuth, (req, res) => {
    db.get('SELECT data FROM user_progress WHERE user_id = ?', [req.userId], (err, row) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(row ? JSON.parse(row.data) : null);
    });
});

app.post('/api/progress', requireAuth, (req, res) => {
    const data = JSON.stringify(req.body);
    db.run('INSERT INTO user_progress (user_id, data) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET data = excluded.data',
    [req.userId, data], (err) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ success: true });
    });
});

app.get('/api/achievements', requireAuth, (req, res) => {
    db.get('SELECT data FROM user_achievements WHERE user_id = ?', [req.userId], (err, row) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(row ? JSON.parse(row.data) : null);
    });
});

app.post('/api/achievements', requireAuth, (req, res) => {
    const data = JSON.stringify(req.body);
    db.run('INSERT INTO user_achievements (user_id, data) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET data = excluded.data',
    [req.userId, data], (err) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ success: true });
    });
});

app.get('/api/leaderboard', requireAuth, (req, res) => {
    const sql = `SELECT users.username, user_progress.data FROM users LEFT JOIN user_progress ON users.id = user_progress.user_id`;
    db.all(sql, [], (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        const result = rows.map(r => {
            let xp = 0;
            if (r.data) {
                try { xp = Number(JSON.parse(r.data).xp) || 0; } catch (e) {}
            }
            return { username: r.username, xp: xp };
        });
        result.sort((a, b) => b.xp - a.xp);
        res.json(result.slice(0, 10));
    });
});

// ========== ОБРАБОТКА ОШИБОК ==========

app.use((req, res) => res.status(404).json({ message: 'Маршрут не найден' }));
app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof multer.MulterError) return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: 'Ошибка загрузки аудио' });
    if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: 'Недопустимые данные запроса' });
    console.error('Непредвиденная ошибка:', err.message);
    res.status(500).json({ message: 'Внутренняя ошибка сервера' });
});

// Запуск
app.listen(port, '0.0.0.0', () => {
    console.log(`╔═══════════════════════════════════════════════╗`);
    console.log(`║    🚀 CyberInterview AI Server v4.8.0        ║`);
    console.log(`║    📍 http://localhost:${port}                ║`);
    console.log(`║    🕒 ${new Date().toLocaleTimeString('ru-RU')}                  ║`);
    console.log(`╚═══════════════════════════════════════════════╝`);
    console.log(`\n📧 Email:   Gmail SMTP (настроен)`);
    console.log(`🤖 LLM:     ${GROQ_MODEL} (Groq)`);
    console.log(`🎙️  Whisper: ${GROQ_WHISPER_MODEL} (Groq)`);
    console.log(`📚 Загружено лекций: ${Object.keys(examTheory).length} из 35`);
    console.log(`\n🌐 Frontend доступен по основному адресу`);
    console.log(`═══════════════════════════════════════════════`);
});