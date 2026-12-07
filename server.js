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

// ========== ИМПОРТ ПРОМТОВ И ЛЕКЦИЙ ==========
const { EVALUATE_SYSTEM_PROMPT, getExamPrompt } = require('./prompts');
const examTheory = require('./exam-theory');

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
app.set('trust proxy', 1); // Доверяем прокси Render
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

// Проверка сессии теперь идет через базу данных Turso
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

// Очистка сессий из БД и лимитов из памяти
setInterval(() => {
    const now = Date.now();
    db.run('DELETE FROM sessions WHERE expires <= ?', [now]);
    for (const [key, value] of limits) if (value.expires <= now) limits.delete(key);
}, 60000).unref();

// Не принимаем межсайтовые запросы на изменение данных.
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

// 1. Распознавание речи (Groq Whisper large-v3)
app.post('/api/transcribe', requireAuth, rateLimit('audio', 15, 600000, true), upload.single('audio'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: 'Аудиофайл не загружен' });
        }

        const audioPath = req.file.path;
        const originalName = req.file.originalname || '';
        const mimeToExt = {
            'audio/webm': '.webm',
            'audio/ogg': '.ogg',
            'audio/mp4': '.mp4',
            'audio/m4a': '.m4a',
            'audio/wav': '.wav',
            'audio/wave': '.wav',
            'audio/x-wav': '.wav',
            'audio/mpeg': '.mp3',
            'audio/flac': '.flac',
            'audio/opus': '.opus'
        };
        const ext = path.extname(originalName).toLowerCase()
            || mimeToExt[req.file.mimetype]
            || '.webm';
        const filename = `answer${ext}`;
        const contentType = req.file.mimetype && req.file.mimetype.startsWith('audio/')
            ? req.file.mimetype
            : 'audio/webm';

        console.log('🎙️ Транскрибация:', {
            receivedName: originalName || '(нет)',
            receivedMime: req.file.mimetype || '(нет)',
            size: req.file.size,
            sentAs: { filename, contentType }
        });

        const formData = new FormData();
        formData.append('file', fs.createReadStream(audioPath), {
            filename,
            contentType
        });
        formData.append('model', GROQ_WHISPER_MODEL);
        formData.append('language', 'ru');
        formData.append('response_format', 'json');
        formData.append('temperature', '0');

        const groqResponse = await axios.post(
            'https://api.groq.com/openai/v1/audio/transcriptions',
            formData,
            {
                headers: {
                    ...formData.getHeaders(),
                    'Authorization': `Bearer ${GROQ_API_KEY}`
                },
                maxBodyLength: Infinity,
                timeout: 120000
            }
        );

        try { fs.unlinkSync(audioPath); } catch (e) {}

        res.json({ text: groqResponse.data.text || '' });
    } catch (error) {
        console.error('Ошибка транскрибации (Groq):', error.response?.data || error.message);
        if (req.file && req.file.path) {
            try { fs.unlinkSync(req.file.path); } catch (e) {}
        }
        res.status(500).json({ error: 'Не удалось распознать речь' });
    }
});

// 2. Анализ ответа через LLM (Groq + OpenAI GPT-OSS 120B)
app.post('/api/evaluate', requireAuth, rateLimit('evaluate', 30, 600000, true), async (req, res) => {
    const { question, answer } = req.body || {};
    if (typeof question !== 'string' || typeof answer !== 'string' || !question.trim() || !answer.trim() || question.length > 3000 || answer.length > 20000) {
        return res.status(400).json({ error: 'Вопрос и ответ обязательны' });
    }

    try {
        const lectureText = examTheory[question];
        let systemPrompt = EVALUATE_SYSTEM_PROMPT;

        if (lectureText) {
            console.log(`📚 Оценка экзаменационного билета: ${question}`);
            systemPrompt = getExamPrompt(lectureText);
        } else {
            console.log(`💬 Оценка обычного вопроса: ${question.substring(0, 60)}...`);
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

        res.json({
            score,
            feedback,
            strengths,
            improvements,
            keyTermsFound: [],
            detailedAnalysis: `Оценка выполнена моделью ${GROQ_MODEL}.`
        });
    } catch (error) {
        console.error('Ошибка оценки через LLM:', error.message || error);
        res.status(503).json({
            error: 'AI-анализ временно недоступен',
            feedback: 'AI-анализ временно недоступен (ошибка обращения к LLM). Попробуйте позже.',
            strengths: [],
            improvements: ['Повторите попытку через минуту'],
            keyTermsFound: [],
            detailedAnalysis: 'Анализ не выполнен из-за технической ошибки.'
        });
    }
});

// ========== ОСТАЛЬНЫЕ МАРШРУТЫ ==========

app.get('/api/health', (req, res) => {
    res.json({
        status: 'OK',
        message: 'CyberInterview AI Server работает',
        version: '4.6.0',
        llm: GROQ_MODEL,
        whisper: GROQ_WHISPER_MODEL,
        examTheoryLoaded: Object.keys(examTheory).length,
        timestamp: new Date().toISOString()
    });
});

// Регистрация
app.post('/api/register', rateLimit('register', 10, 900000), async (req, res) => {
    const { username, password } = req.body || {};

    if (typeof username !== 'string' || !username.trim() || username.length > 80 || typeof password !== 'string' || !password || Buffer.byteLength(password, 'utf8') > 72) {
        return res.status(400).json({ message: 'Не указаны имя пользователя или пароль' });
    }
    if (password.length < 6) {
        return res.status(400).json({ message: 'Пароль должен содержать минимум 6 символов' });
    }

    try {
        const hashedPassword = await bcrypt.hash(password, saltRounds);
        db.run(
            'INSERT INTO users (username, password) VALUES (?, ?)',
            [username, hashedPassword],
            function (err) {
                if (err) {
                    if (err.message.includes('UNIQUE constraint failed')) {
                        return res.status(400).json({ message: 'Пользователь с таким именем уже существует' });
                    }
                    console.error('Ошибка при регистрации:', err);
                    return res.status(500).json({ message: 'Ошибка при регистрации пользователя' });
                }
                console.log(`Пользователь зарегистрирован: ${username}, ID: ${this.lastID}`);
                res.status(201).json({ message: 'Пользователь успешно зарегистрирован', userId: this.lastID, username: username });
            }
        );
    } catch (error) {
        console.error('Ошибка при хэшировании пароля:', error);
        res.status(500).json({ message: 'Внутренняя ошибка сервера' });
    }
});

// Вход
app.post('/api/login', rateLimit('login', 15, 900000), async (req, res) => {
    const { username, password } = req.body || {};

    if (typeof username !== 'string' || !username.trim() || username.length > 80 || typeof password !== 'string' || !password || Buffer.byteLength(password, 'utf8') > 72) {
        return res.status(400).json({ message: 'Не указаны имя пользователя или пароль' });
    }

    try {
        db.get('SELECT * FROM users WHERE username = ?', [username], async (err, row) => {
            if (err) {
                console.error('Ошибка при поиске пользователя:', err);
                return res.status(500).json({ message: 'Внутренняя ошибка сервера' });
            }
            if (!row) {
                return res.status(401).json({ message: 'Неверное имя пользователя или пароль' });
            }
            let passwordMatch;
            try { passwordMatch = await bcrypt.compare(password, row.password); } catch (err) { return res.status(500).json({ message: 'Ошибка проверки пароля' }); }
            if (!passwordMatch) {
                return res.status(401).json({ message: 'Неверное имя пользователя или пароль' });
            }
            
            console.log(`Пользователь вошел: ${username}, ID: ${row.id}`);
            
            const oldToken = tokenOf(req);
            if (oldToken) db.run('DELETE FROM sessions WHERE token = ?', [oldToken]);
            
            const token = crypto.randomBytes(32).toString('hex');
            
            // Сохраняем сессию в базу данных Turso!
            db.run('INSERT INTO sessions (token, user_id, expires) VALUES (?, ?, ?)', 
                [token, row.id, Date.now() + SESSION_MS], 
                (insertErr) => {
                    if (insertErr) {
                        console.error('Ошибка сохранения сессии:', insertErr);
                        return res.status(500).json({ message: 'Ошибка сохранения сессии' });
                    }
                    res.set('Set-Cookie', `cyber_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${secureCookie}`);
                    res.json({ message: 'Вход выполнен успешно', userId: row.id, username: row.username, registrationDate: row.registration_date });
                }
            );
        });
    } catch (error) {
        console.error('Ошибка при проверке пароля:', error);
        res.status(500).json({ message: 'Внутренняя ошибка сервера' });
    }
});

app.post('/api/logout', (req, res) => {
    const token = tokenOf(req);
    if (token) {
        db.run('DELETE FROM sessions WHERE token = ?', [token]);
    }
    res.set('Set-Cookie', `cyber_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secureCookie}`);
    res.json({ message: 'Выход выполнен' });
});

// Профиль
app.get('/api/profile', requireAuth, (req, res) => {
    const userId = req.userId;
    if (req.query.userId !== undefined && String(req.query.userId) !== String(userId)) return res.status(403).json({ message: 'Доступ запрещён' });
    if (!userId) {
        return res.status(400).json({ message: 'ID пользователя не указан' });
    }
    db.get('SELECT id, username, registration_date, profile_picture FROM users WHERE id = ?', [userId], (err, row) => {
        if (err) {
            console.error('Ошибка при запросе профиля:', err);
            return res.status(500).json({ message: 'Внутренняя ошибка сервера' });
        }
        if (!row) {
            return res.status(404).json({ message: 'Пользователь не найден' });
        }
        res.json(row);
    });
});

// Фото профиля
app.put('/api/profile/picture', requireAuth, (req, res) => {
    const { profilePicture, userId: requestedId } = req.body || {};
    const userId = req.userId;
    if (requestedId !== undefined && String(requestedId) !== String(userId)) return res.status(403).json({ message: 'Доступ запрещён' });
    if (typeof profilePicture !== 'string' || profilePicture.length > 1400000 || !/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(profilePicture)) return res.status(400).json({ message: 'Допустимо только изображение PNG, JPEG, WebP или GIF в base64' });
    if (!userId || !profilePicture) {
        return res.status(400).json({ message: 'Не указаны ID пользователя или фотография профиля' });
    }
    db.run('UPDATE users SET profile_picture = ? WHERE id = ?', [profilePicture, userId], function (err) {
        if (err) {
            console.error('Ошибка при обновлении фотографии профиля:', err);
            return res.status(500).json({ message: 'Ошибка при обновлении фотографии профиля' });
        }
        if (this.changes === 0) {
            return res.status(404).json({ message: 'Пользователь не найден' });
        }
        res.json({ message: 'Фотография профиля успешно обновлена' });
    });
});

// ========== ПРОГРЕСС, ДОСТИЖЕНИЯ И ЛИДЕРБОРД ==========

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

// Таблица лидеров (сортировка на стороне сервера в JS)
app.get('/api/leaderboard', requireAuth, (req, res) => {
    const sql = `
        SELECT users.username, user_progress.data 
        FROM users
        LEFT JOIN user_progress ON users.id = user_progress.user_id
    `;
    
    db.all(sql, [], (err, rows) => {
        if (err) {
            console.error('Ошибка загрузки лидерборда:', err);
            return res.status(500).json({ error: err.message });
        }
        
        // Парсим JSON и достаем XP прямо в JS
        const result = rows.map(r => {
            let xp = 0;
            if (r.data) {
                try {
                    const parsed = JSON.parse(r.data);
                    xp = Number(parsed.xp) || 0; // Принудительно делаем числом
                } catch (e) {
                    console.error('Ошибка парсинга JSON для лидерборда:', e);
                }
            }
            return { username: r.username, xp: xp };
        });
        
        // Сортируем по убыванию XP
        result.sort((a, b) => b.xp - a.xp);
        
        // Отдаем только топ-10
        res.json(result.slice(0, 10));
    });
});

// ========== ОБРАБОТКА ОШИБОК ==========

// Не раздаём исходники сервера, .env, БД и временные загрузки.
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
    console.log(`║    🚀 CyberInterview AI Server v4.6.0        ║`);
    console.log(`║    📍 http://localhost:${port}                ║`);
    console.log(`║    🕒 ${new Date().toLocaleTimeString('ru-RU')}                  ║`);
    console.log(`╚═══════════════════════════════════════════════╝`);
    console.log(`\n🤖 LLM:     ${GROQ_MODEL} (Groq)`);
    console.log(`🎙️  Whisper: ${GROQ_WHISPER_MODEL} (Groq)`);
    console.log(`📚 Загружено лекций: ${Object.keys(examTheory).length} из 35`);
    console.log(`\n📊 Доступные API эндпоинты:`);
    console.log(`   GET  /api/health           - Проверка работы сервера`);
    console.log(`   POST /api/register         - Регистрация пользователя`);
    console.log(`   POST /api/login            - Вход пользователя`);
    console.log(`   POST /api/logout           - Выход`);
    console.log(`   GET  /api/profile          - Получение профиля`);
    console.log(`   PUT  /api/profile/picture  - Обновление фото профиля`);
    console.log(`   GET  /api/progress         - Получение прогресса пользователя`);
    console.log(`   POST /api/progress         - Сохранение прогресса пользователя`);
    console.log(`   GET  /api/achievements     - Получение достижений`);
    console.log(`   POST /api/achievements     - Сохранение достижений`);
    console.log(`   GET  /api/leaderboard      - Таблица лидеров (Топ-10)`);
    console.log(`   POST /api/transcribe       - Распознавание речи (Groq Whisper)`);
    console.log(`   POST /api/evaluate         - AI анализ ответа (Groq GPT-OSS 120B)`);
    console.log(`\n🌐 Frontend доступен по основному адресу`);
    console.log(`═══════════════════════════════════════════════`);
});