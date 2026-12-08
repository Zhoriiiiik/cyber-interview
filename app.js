// ============ СОСТОЯНИЕ И ДАННЫЕ ============
let state = {
    currentPage: 'login',
    currentTopic: null,
    currentQuestion: 0,
    timeLeft: 240, 
    isRecording: false, isTranscribing: false, results: [],
    isAuthenticated: false, currentUser: null, userId: null,
    userStats: { completedInterviews: 0, totalQuestions: 0, averageScore: 0, totalTime: 0 },
    currentFeedback: null, currentTopicQuestions: [], selectedQuestionIndices: [],
    selectedDifficulty: 'all',
    homeState: { miniQuiz: { questions: [], answers: [], currentIdx: 0, score: 0, isComplete: false }, searchQuery: '' },
    userProgress: { 
        topicScores: {}, activity: [], answers: [], streak: 0, lastActiveDate: null, 
        totalInterviews: 0, totalQuestions: 0, averageScore: 0, totalTime: 0,
        xp: 0, rank: 'Script Kiddie', achievements: [], dailyQuizDone: false, lastQuizDate: null,
        masteredQuestions: [] // ⭐ Хранит тексты вопросов, на которые уже дали правильный ответ
    },
    leaderboard: [],
    resultsFilter: 'all',
    quizState: { currentQuestion: 0, score: 0, answers: [], isFinished: false, topicId: null },
    subQuizState: { isOpen: false, title: '', questions: [], currentQuestion: 0, score: 0, isFinished: false, sourceQuestion: '' },
    achievements: { unlocked: [], stats: { totalInterviews: 0, totalQuestions: 0, topicsCompleted: [], bestScores: [], perfectScores: 0, quizRecord: 0 } },
    resetToken: null // ⭐ Для хранения токена из ссылки сброса пароля
};

let mediaRecorder = null, audioChunks = [], recordingStream = null, recordingTimer = null;
let recordingGeneration = 0, microphonePending = false;
let currentTranscript = '', currentAudioMime = '', livePreviewText = '', previewRecognition = null, toastTimeout = null;

// ⭐ ДОСТИЖЕНИЯ (Расширенные)
const achievementsList = [
    { id: 'first_step', icon: 'fas fa-rocket', title: 'Первый шаг', desc: 'Проведено 1 собеседование', condition: (stats, p) => p.totalInterviews >= 1 },
    { id: 'on_fire', icon: 'fas fa-fire', title: 'На волне', desc: '5 вопросов за сессию', condition: (stats, p) => p.totalQuestions >= 5 },
    { id: 'expert', icon: 'fas fa-brain', title: 'Эксперт', desc: 'Средний балл ≥ 90', condition: (stats, p) => p.averageScore >= 90 && p.totalQuestions >= 3 },
    { id: 'researcher', icon: 'fas fa-folder-open', title: 'Исследователь', desc: 'Пройдены 3 темы', condition: (stats, p) => Object.keys(p.topicScores).filter(k => p.topicScores[k].attempts > 0).length >= 3 },
    { id: 'sprinter', icon: 'fas fa-bolt', title: 'Спринтер', desc: 'Ответ за 60 сек', condition: (stats, p) => (stats.fastAnswers || 0) >= 1 },
    { id: 'sharpshooter', icon: 'fas fa-crosshairs', title: 'Меткий', desc: '3 ответа 80%+ подряд', condition: (stats, p) => (stats.consecutiveHighScores || 0) >= 3 },
    { id: 'perfectionist', icon: 'fas fa-gem', title: 'Перфекционист', desc: '100% по теме', condition: (stats, p) => (stats.perfectScores || 0) >= 1 },
    { id: 'quiz_master', icon: 'fas fa-star', title: 'Новичок года', desc: 'Рекорд в квизе ≥ 75%', condition: (stats, p) => p.quizRecord >= 75 },
    { id: 'streak_3', icon: 'fas fa-calendar-check', title: '3 дня подряд', desc: 'Streak 3 дня', condition: (stats, p) => p.streak >= 3 },
    { id: 'streak_7', icon: 'fas fa-calendar-alt', title: 'Неделя силы', desc: 'Streak 7 дней', condition: (stats, p) => p.streak >= 7 },
    { id: 'streak_30', icon: 'fas fa-crown', title: 'Месяц дисциплины', desc: 'Streak 30 дней', condition: (stats, p) => p.streak >= 30 },
    { id: 'xp_100', icon: 'fas fa-medal', title: 'Новичок', desc: 'Набрано 100 XP', condition: (stats, p) => p.xp >= 100 },
    { id: 'xp_500', icon: 'fas fa-award', title: 'Боец', desc: 'Набрано 500 XP', condition: (stats, p) => p.xp >= 500 },
    { id: 'xp_1000', icon: 'fas fa-trophy', title: 'Ветеран', desc: 'Набрано 1000 XP', condition: (stats, p) => p.xp >= 1000 },
    { id: 'daily_quiz', icon: 'fas fa-sun', title: 'Зарядка для ума', desc: 'Пройден дневной квиз', condition: (stats, p) => p.dailyQuizDone === true }
];

// ============ ВСПОМОГАТЕЛЬНЫЕ ============
function shuffleArray(arr) { for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; }
function getQuestionWord(count) { if (count % 10 === 1 && count % 100 !== 11) return 'вопрос'; if ([2, 3, 4].includes(count % 10) && ![12, 13, 14].includes(count % 100)) return 'вопроса'; return 'вопросов'; }
function getDayWord(n) { if (n % 10 === 1 && n % 100 !== 11) return 'день'; if ([2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100)) return 'дня'; return 'дней'; }
function formatTime(seconds) { const mins = Math.floor(seconds / 60); const secs = seconds % 60; return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`; }
function escapeHtml(str) { if (!str) return ''; return String(str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function getGreeting() { const hour = new Date().getHours(); if (hour < 6) return 'Доброй ночи'; if (hour < 12) return 'Доброе утро'; if (hour < 18) return 'Добрый день'; return 'Добрый вечер'; }
function formatDate(ts) { const d = new Date(ts); const diffMs = new Date() - d; const diffMin = Math.floor(diffMs / 60000); if (diffMin < 1) return 'только что'; if (diffMin < 60) return `${diffMin} мин назад`; const diffH = Math.floor(diffMin / 60); if (diffH < 24) return `${diffH} ч назад`; const diffD = Math.floor(diffH / 24); if (diffD < 7) return `${diffD} дн назад`; return d.toLocaleDateString('ru-RU', { day: '2-digit', month: 'short' }); }
function getExtensionFromMime(mime) { if (!mime) return 'webm'; if (mime.includes('webm')) return 'webm'; if (mime.includes('ogg')) return 'ogg'; if (mime.includes('mp4') || mime.includes('m4a')) return 'mp4'; if (mime.includes('wav')) return 'wav'; if (mime.includes('mpeg') || mime.includes('mp3')) return 'mp3'; if (mime.includes('flac')) return 'flac'; if (mime.includes('opus')) return 'opus'; return 'webm'; }

function getAllTopicQuestions(topicId) {
    const topicData = questions[topicId]; if (!topicData) return [];
    let all = [];
    ['easy', 'medium', 'hard', 'expert'].forEach(diff => {
        if (topicData[diff]) topicData[diff].forEach(q => all.push({ text: q, difficulty: diff }));
    });
    return all;
}

function prepareQuizQuestion(item) {
    const options = shuffleArray(item.options.map((text, index) => ({ text, isCorrect: index === item.correct })));
    return { q: item.q, options: options.map(o => o.text), correct: options.findIndex(o => o.isCorrect) };
}
function generateQuizForQuestion(questionText, topicId) {
    let pool = quizBank.filter(q => q.topicId === topicId);
    
    // ⭐ ИСПРАВЛЕНИЕ: Если название вопроса совпадает с подтемой (билетом), фильтруем строго по ней.
    if (pool.some(q => q.subtopic === questionText)) {
        pool = pool.filter(q => q.subtopic === questionText);
    }
    
    const text = questionText.toLowerCase();
    const score = q => q.keywords.reduce((sum, key) => sum + (text.includes(key) ? key.length : 0), 0);
    const specific = customQuizzes[questionText] || [];
    const ordered = shuffleArray([...pool]).sort((a, b) => score(b) - score(a));
    const picked = [...specific, ...ordered].filter((q, i, all) => all.findIndex(x => x.q === q.q) === i).slice(0, 10);
    return shuffleArray(picked.map(prepareQuizQuestion));
}
function generateQuizForSubtopic(topicId, subtopic) {
    return shuffleArray(quizBank.filter(q => q.topicId === topicId && q.subtopic === subtopic)).map(prepareQuizQuestion);
}
function quizPercent(score, count) { return count ? Math.round(score / count * 100) : 0; }
function updateQuizRecord(score, count) {
    state.userProgress.quizRecord = Math.max(state.userProgress.quizRecord || 0, quizPercent(score, count));
    updateStreak(); saveUserProgress(); checkAndUnlockAchievements();
}

// ============ РАНГИ И XP ============
const RANKS = [
    { name: 'Script Kiddie', minXp: 0, color: 'text-mute', bg: 'bg-cream-200', icon: 'fas fa-child' },
    { name: 'Junior', minXp: 100, color: 'text-sage-600', bg: 'bg-sage-100', icon: 'fas fa-seedling' },
    { name: 'Middle', minXp: 300, color: 'text-lavender-600', bg: 'bg-lavender-100', icon: 'fas fa-shield-alt' },
    { name: 'Senior', minXp: 700, color: 'text-yellow-600', bg: 'bg-yellow-100', icon: 'fas fa-sword' },
    { name: 'Lead', minXp: 1500, color: 'text-rose-500', bg: 'bg-rose-100', icon: 'fas fa-crown' },
    { name: 'CISO', minXp: 3000, color: 'text-purple-600', bg: 'bg-purple-100', icon: 'fas fa-chess-king' }
];

function getRank(xp) {
    let currentRank = RANKS[0];
    for (let i = RANKS.length - 1; i >= 0; i--) {
        if (xp >= RANKS[i].minXp) { currentRank = RANKS[i]; break; }
    }
    return currentRank;
}
function getNextRank(xp) {
    for (let i = 0; i < RANKS.length; i++) {
        if (xp < RANKS[i].minXp) return RANKS[i];
    }
    return null; // Максимальный ранг
}

function addXP(amount, reason) {
    const oldRank = getRank(state.userProgress.xp);
    state.userProgress.xp = (state.userProgress.xp || 0) + amount;
    const newRank = getRank(state.userProgress.xp);
    state.userProgress.rank = newRank.name;
    
    saveUserProgress();
    
    if (newRank.name !== oldRank.name) {
        showToast({ icon: 'fas fa-arrow-up', title: 'Новый ранг!', desc: `Вы достигли ранга ${newRank.name}` });
    } else {
        showToast({ icon: 'fas fa-star', title: `+${amount} XP`, desc: reason });
    }
}

// ============ ПЕРСИСТЕНЦИЯ (БАЗА ДАННЫХ) ============
async function loadUserProgress() {
    if (!state.userId) return;
    try {
        const res = await fetch('/api/progress');
        if (res.ok) {
            const data = await res.json();
            if (data) {
                state.userProgress = { ...state.userProgress, ...data };
                if (!Array.isArray(state.userProgress.answers)) state.userProgress.answers = [];
                if (!Array.isArray(state.userProgress.activity)) state.userProgress.activity = [];
                if (!state.userProgress.topicScores || typeof state.userProgress.topicScores !== 'object') state.userProgress.topicScores = {};
                if (state.userProgress.xp === undefined) state.userProgress.xp = 0;
                if (!Array.isArray(state.userProgress.masteredQuestions)) state.userProgress.masteredQuestions = [];
                if (state.userProgress.activity.length > 0 && state.userProgress.answers.length === 0) migrateFromActivity();
            }
        }
    } catch (e) { console.error('Ошибка загрузки прогресса:', e); }
}

function saveUserProgress() { 
    if (!state.userId) return; 
    fetch('/api/progress', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state.userProgress)
    }).then(() => {
        if (state.currentPage === 'home') loadLeaderboard();
    }).catch(e => console.error('Ошибка сохранения прогресса:', e));
}

async function loadLeaderboard() {
    try {
        const res = await fetch('/api/leaderboard');
        if (res.ok) {
            state.leaderboard = await res.json();
            if (state.currentPage === 'home') renderApp();
        }
    } catch (e) { console.error('Ошибка загрузки лидерборда:', e); }
}

function migrateFromActivity() {
    const activity = state.userProgress.activity || []; if (activity.length === 0) return;
    const sorted = [...activity].sort((a, b) => (a.date || 0) - (b.date || 0));
    sorted.forEach(a => {
        if (!a.topicId) return;
        if (!state.userProgress.topicScores[a.topicId]) state.userProgress.topicScores[a.topicId] = { lastScore: 0, bestScore: 0, attempts: 0, answersCount: 0 };
        const prog = state.userProgress.topicScores[a.topicId];
        prog.attempts++; prog.answersCount++;
        if ((a.score || 0) > prog.bestScore) prog.bestScore = a.score || 0;
        prog.lastScore = a.score || 0;
    });
    state.userProgress.totalQuestions = activity.length;
    state.userProgress.averageScore = Math.round(activity.reduce((s, a) => s + (a.score || 0), 0) / activity.length);
    state.userProgress.answers = sorted.reverse().map(a => ({
        id: (a.date || Date.now()) + Math.random(), topicId: a.topicId, topicTitle: a.topicTitle || 'Тема',
        question: a.question || '', answer: '(ответ не сохранился — миграция)', score: a.score || 0,
        feedback: 'Данные восстановлены.', strengths: [], improvements: [], date: a.date || Date.now()
    }));
    saveUserProgress(); syncUserStats();
}

function syncUserStats() {
    state.userStats = {
        completedInterviews: state.userProgress.totalInterviews || 0,
        totalQuestions: state.userProgress.totalQuestions || 0,
        averageScore: state.userProgress.averageScore || 0,
        totalTime: state.userProgress.totalTime || 0
    };
}
function updateStreak() {
    const today = new Date().toDateString(); const last = state.userProgress.lastActiveDate;
    if (last === today) return;
    const previousDay = new Date(); previousDay.setDate(previousDay.getDate() - 1);
    const yesterday = previousDay.toDateString();
    state.userProgress.streak = (last === yesterday) ? (state.userProgress.streak || 0) + 1 : 1;
    state.userProgress.lastActiveDate = today;
    saveUserProgress();
}

function recordAnswer(topicId, topicTitle, question, answer, evalData) {
    if (!Array.isArray(state.userProgress.answers)) state.userProgress.answers = [];
    state.userProgress.answers.unshift({ id: Date.now() + Math.random(), topicId, topicTitle, question, answer, score: evalData.score, feedback: evalData.feedback || '', strengths: evalData.strengths || [], improvements: evalData.improvements || [], date: Date.now() });
    if (!state.userProgress.topicScores[topicId]) state.userProgress.topicScores[topicId] = { lastScore: 0, bestScore: 0, attempts: 0, answersCount: 0 };
    const prog = state.userProgress.topicScores[topicId];
    prog.lastScore = evalData.score; prog.attempts = (prog.attempts || 0) + 1; prog.answersCount = (prog.answersCount || 0) + 1;
    if (evalData.score > prog.bestScore) prog.bestScore = evalData.score;
    state.userProgress.totalQuestions = (state.userProgress.totalQuestions || 0) + 1;
    state.userProgress.averageScore = Math.round(state.userProgress.answers.reduce((s, a) => s + a.score, 0) / state.userProgress.answers.length);
    state.userProgress.activity.unshift({ topicId, topicTitle, question: question.length > 80 ? question.slice(0, 80) + '…' : question, score: evalData.score, date: Date.now() });
    state.userProgress.activity = state.userProgress.activity.slice(0, 10);
    
    // ⭐ ЛОГИКА ОСВОЕННЫХ ВОПРОСОВ
    if (!state.userProgress.masteredQuestions) state.userProgress.masteredQuestions = [];
    const isNew = !state.userProgress.masteredQuestions.includes(question);
    
    if (isNew) {
        state.userProgress.masteredQuestions.push(question);
        addXP(10, 'Ответ на новый вопрос');
    } else {
        addXP(2, 'Ответ на изученный вопрос'); // Даем мало XP за повтор
    }
    
    saveUserProgress(); syncUserStats();
}

// ============ МИНИ-КВИЗ (10 ВОПРОСОВ) ============
function ensureHomeState() {
    if (!state.homeState.miniQuiz || !state.homeState.miniQuiz.questions.length) restartMiniQuiz(true);
}
function restartMiniQuiz(silent = false) {
    const selected = shuffleArray([...quizBank]).slice(0, 10).map(prepareQuizQuestion);
    state.homeState.miniQuiz = { questions: selected, answers: new Array(selected.length).fill(null), currentIdx: 0, score: 0, isComplete: false, newCorrectCount: 0 };
    if (state.userProgress.lastQuizDate !== new Date().toDateString()) state.userProgress.dailyQuizDone = false;
    if (!silent) renderApp();
}
function answerMiniQuiz(optionIndex) {
    const mq = state.homeState.miniQuiz;
    const q = mq.questions[mq.currentIdx];
    if (!state.isAuthenticated || mq.isComplete || !q || !Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= q.options.length || mq.answers[mq.currentIdx] !== null) return;
    const userId = state.userId;
    mq.answers[mq.currentIdx] = optionIndex;
    
    if (optionIndex === q.correct) {
        mq.score++;
        if (!state.userProgress.masteredQuestions) state.userProgress.masteredQuestions = [];
        if (!state.userProgress.masteredQuestions.includes(q.q)) {
            state.userProgress.masteredQuestions.push(q.q);
            mq.newCorrectCount = (mq.newCorrectCount || 0) + 1;
        }
    }
    
    renderApp();
    setTimeout(() => {
        if (state.homeState.miniQuiz !== mq || state.userId !== userId || !state.isAuthenticated) return;
        if (mq.currentIdx < mq.questions.length - 1) mq.currentIdx++;
        else {
            mq.isComplete = true;
            const today = new Date().toDateString();
            if (state.userProgress.lastQuizDate !== today) {
                state.userProgress.lastQuizDate = today;
                state.userProgress.dailyQuizDone = true;
                const xpToAdd = 10 + (mq.newCorrectCount || 0) * 3;
                addXP(xpToAdd, 'Пройден дневной квиз');
            }
            updateQuizRecord(mq.score, mq.questions.length);
        }
        if (state.currentPage === 'home') renderApp();
    }, 1300);
}

// ============ ПОИСК ============
function handleSearchInput(e) { state.homeState.searchQuery = e.target.value; updateSearchResults(e.target.value); }
function updateSearchResults(query) {
    const resultsEl = document.getElementById('searchResults'); if (!resultsEl) return;
    if (!query || !query.trim()) { resultsEl.style.display = 'none'; resultsEl.innerHTML = ''; return; }
    const q = query.toLowerCase(); const results = [];
    topics.forEach(t => {
        getAllTopicQuestions(t.id).forEach(item => {
            if (item.text.toLowerCase().includes(q)) results.push({ topicId: t.id, topicTitle: t.title, question: item.text, difficulty: item.difficulty });
        });
    });
    resultsEl.style.display = 'block';
    if (results.length === 0) { resultsEl.innerHTML = '<div class="p-4 text-sm text-mute text-center">Ничего не найдено 🤷</div>'; return; }
    const visible = results.slice(0, 10);
    resultsEl.innerHTML = visible.map(r => {
        const idx = r.question.toLowerCase().indexOf(q);
        const hl = escapeHtml(r.question.slice(0, idx)) + '<mark>' + escapeHtml(r.question.slice(idx, idx + q.length)) + '</mark>' + escapeHtml(r.question.slice(idx + q.length));
        return `<div class="search-result-item"><span class="search-result-topic">${escapeHtml(r.topicTitle)} · ${escapeHtml(r.difficulty)}</span>${hl}</div>`;
    }).join('');
    resultsEl.querySelectorAll('.search-result-item').forEach((el, i) => el.addEventListener('click', () => {
        const r = visible[i]; startSingleQuestion(r.topicId, r.question, r.difficulty);
    }));
}
function startSingleQuestion(topicId, questionText, difficulty) {
    state.homeState.searchQuery = ''; cleanupRecording(); resetRecordingState();
    state.currentTopic = topicId; state.currentTopicQuestions = [{ text: questionText, difficulty }];
    state.currentQuestion = 0; state.timeLeft = 240; state.results = []; state.currentFeedback = null;
    navigate('interview', topicId);
}

// ============ API ============
async function register(username, email, password) {
    try {
        const response = await fetch('/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, email, password }) });
        const data = await response.json(); return { success: response.ok, data, error: !response.ok ? data.message : null };
    } catch (error) { return { success: false, error: 'Ошибка сети' }; }
}
async function login(username, password) {
    try {
        const response = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
        const data = await response.json(); return { success: response.ok, data, error: !response.ok ? data.message : null };
    } catch (error) { return { success: false, error: 'Ошибка сети' }; }
}
async function forgotPassword(email) {
    try {
        const response = await fetch('/api/forgot-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
        const data = await response.json(); return { success: response.ok, data, error: !response.ok ? data.error : null };
    } catch (error) { return { success: false, error: 'Ошибка сети' }; }
}
async function resetPassword(token, newPassword) {
    try {
        const response = await fetch('/api/reset-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, newPassword }) });
        const data = await response.json(); return { success: response.ok, data, error: !response.ok ? data.error : null };
    } catch (error) { return { success: false, error: 'Ошибка сети' }; }
}

// ============ ДОСТИЖЕНИЯ ============
async function loadAchievements() {
    state.achievements = { unlocked: [], stats: { totalInterviews: 0, totalQuestions: 0, topicsCompleted: [], bestScores: [], perfectScores: 0, quizRecord: 0 } };
    if (!state.userId) return;
    try {
        const res = await fetch('/api/achievements');
        if (res.ok) {
            const data = await res.json();
            if (data) state.achievements = { ...state.achievements, ...data };
        }
    } catch (e) { console.error('Ошибка загрузки достижений:', e); }
}

function saveAchievements() { 
    if (!state.userId) return;
    fetch('/api/achievements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state.achievements)
    }).catch(e => console.error('Ошибка сохранения достижений:', e));
}

function checkAndUnlockAchievements() {
    const newlyUnlocked = [];
    achievementsList.forEach(ach => {
        if (!state.achievements.unlocked.includes(ach.id) && ach.condition(state.achievements.stats, state.userProgress)) { 
            state.achievements.unlocked.push(ach.id); 
            newlyUnlocked.push(ach); 
        }
    });
    saveAchievements();
    if (newlyUnlocked.length > 0) { 
        newlyUnlocked.forEach(ach => showToast(ach)); 
    }
}
function showToast(achievement) {
    const container = document.getElementById('toast-container'); if (!container) return;
    const toast = document.createElement('div'); toast.className = 'toast';
    toast.innerHTML = `<div class="toast-icon"><i class="${achievement.icon}"></i></div><div class="toast-content"><div class="toast-title">${achievement.title || 'Награда'}</div><div class="toast-message">${achievement.desc}</div></div>`;
    container.appendChild(toast);
    setTimeout(() => { toast.classList.add('hiding'); setTimeout(() => toast.remove(), 300); }, 4000);
}

// ============ ТЕСТ К ВОПРОСУ (МОДАЛКА) ============
function openSubQuiz(questionText) {
    const quizQuestions = generateQuizForQuestion(questionText, state.currentTopic);
    const difficulty = getAllTopicQuestions(state.currentTopic).find(q => q.text === questionText)?.difficulty || 'medium';
    showSubQuiz(quizQuestions, questionText, difficulty, 'Тест к вопросу');
}
function openSubQuizByIndex(index) {
    const q = state.currentTopicQuestions[index];
    if (q) openSubQuiz(q.text);
}
function openSubtopicQuiz(index) {
    const topic = topics.find(t => t.id === state.currentTopic);
    const subtopic = topic?.subtopics[index];
    if (subtopic) showSubQuiz(generateQuizForSubtopic(topic.id, subtopic), '', null, subtopic);
}
function showSubQuiz(quizQuestions, sourceQuestion, difficulty, title) {
    if (!state.isAuthenticated || !quizQuestions.length) return;
    state.subQuizState = { isOpen: true, title, questions: quizQuestions, currentQuestion: 0, score: 0, isFinished: false, sourceQuestion, difficulty, selected: null, topicId: state.currentTopic, newCorrectCount: 0 };
    renderApp();
}
function closeSubQuiz() { state.subQuizState.isOpen = false; renderApp(); }
function answerSubQuiz(optionIndex) {
    const sq = state.subQuizState;
    const q = sq.questions[sq.currentQuestion];
    if (!state.isAuthenticated || !sq.isOpen || sq.isFinished || sq.selected !== null || !q || !Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= q.options.length) return;
    const userId = state.userId;
    sq.selected = optionIndex;
    
    if (optionIndex === q.correct) {
        sq.score++;
        if (!state.userProgress.masteredQuestions) state.userProgress.masteredQuestions = [];
        if (!state.userProgress.masteredQuestions.includes(q.q)) {
            state.userProgress.masteredQuestions.push(q.q);
            sq.newCorrectCount = (sq.newCorrectCount || 0) + 1;
        }
    }
    
    renderApp();
    setTimeout(() => {
        if (state.subQuizState !== sq || !sq.isOpen || state.userId !== userId || !state.isAuthenticated) return;
        if (sq.currentQuestion < sq.questions.length - 1) { 
            sq.currentQuestion++; sq.selected = null; 
        } else {
            sq.isFinished = true;
            // 5 XP за новые правильные ответы, 1 XP за повторные
            const newXp = (sq.newCorrectCount || 0) * 5;
            const oldXp = (sq.score - (sq.newCorrectCount || 0)) * 1;
            const totalXp = newXp + oldXp;
            
            if (totalXp > 0) addXP(totalXp, 'Пройден тест');
            updateQuizRecord(sq.score, sq.questions.length);
        }
        renderApp();
    }, 1000);
}
function startInterviewFromQuiz() {
    const { sourceQuestion, topicId, difficulty } = state.subQuizState;
    closeSubQuiz();
    if (sourceQuestion) startSingleQuestion(topicId, sourceQuestion, difficulty);
    else openQuestionSelection(topicId);
}

// ============ ТАБЛИЦА ЛИДЕРОВ ============
function renderLeaderboard() {
    const allPlayers = state.leaderboard || [];
    
    if (allPlayers.length === 0) {
        return `<div class="cyber-card p-5 text-center text-mute text-sm">Загрузка таблицы лидеров...</div>`;
    }
    
    return `
        <div class="cyber-card p-5">
            <div class="flex items-center justify-between mb-4">
                <h3 class="font-bold text-ink flex items-center"><i class="fas fa-crown text-yellow-500 mr-2"></i>Таблица лидеров (Топ-10)</h3>
            </div>
            <table class="leaderboard-table">
                <thead>
                    <tr>
                        <th>#</th>
                        <th>Игрок</th>
                        <th>Ранг</th>
                        <th>XP</th>
                    </tr>
                </thead>
                <tbody>
                    ${allPlayers.map((p, i) => {
                        const isMe = p.username === state.currentUser;
                        const rank = getRank(p.xp || 0);
                        let rankClass = i === 0 ? 'gold' : i === 1 ? 'silver' : i === 2 ? 'bronze' : '';
                        return `
                            <tr class="${isMe ? 'me' : ''}">
                                <td class="lb-rank ${rankClass}">${i + 1}</td>
                                <td>
                                    <div class="lb-user">
                                        <div class="lb-avatar" style="background: ${isMe ? 'var(--sage-400)' : 'var(--lav-400)'}">${escapeHtml(p.username.charAt(0).toUpperCase())}</div>
                                        <span>${escapeHtml(p.username)} ${isMe ? '(Вы)' : ''}</span>
                                    </div>
                                </td>
                                <td><span class="rank-badge ${rank.bg} ${rank.color}" style="font-size:11px; padding:2px 6px;">${rank.name}</span></td>
                                <td class="lb-xp">${p.xp || 0}</td>
                            </tr>
                        `;
                    }).join('')}
                </tbody>
            </table>
        </div>
    `;
}

// ============ РЕНДЕРИНГ ============
function renderHeader() {
    if (!state.isAuthenticated) return '';
    const streak = state.userProgress.streak || 0;
    
    return `
        <header class="sticky top-0 z-50 bg-cream-50/90 backdrop-blur-md border-b border-cream-300">
            <div class="w-full px-4 xl:px-6 2xl:px-8 py-3">
                <div class="flex items-center justify-between gap-4">
                    <button onclick="navigate('home')" class="flex items-center gap-2 group">
                        <div class="w-9 h-9 rounded-lg bg-sage-400 flex items-center justify-center shadow-sm group-hover:scale-105 transition-transform"><i class="fas fa-shield-alt text-white text-sm"></i></div>
                        <span class="font-extrabold text-ink hidden sm:block">CyberInterview<span class="text-sage-500">.AI</span></span>
                    </button>
                    <nav class="hidden md:flex items-center gap-1">
                        <button onclick="navigate('home')" class="px-3 py-2 text-sm font-medium text-mute hover:text-ink hover:bg-cream-200 rounded-lg transition">Главная</button>
                        <button onclick="navigate('topics')" class="px-3 py-2 text-sm font-medium text-mute hover:text-ink hover:bg-cream-200 rounded-lg transition">Темы</button>
                        <button onclick="navigate('results')" class="px-3 py-2 text-sm font-medium text-mute hover:text-ink hover:bg-cream-200 rounded-lg transition">Результаты</button>
                    </nav>
                    <div class="flex items-center gap-3">
                        ${streak > 0 ? `<div class="streak-badge"><i class="fas fa-fire"></i>${streak}</div>` : ''}
                        <div class="achievement-counter"><i class="fas fa-star text-yellow-500"></i><span>${state.userProgress.xp || 0} XP</span></div>
                        
                        <!-- ⭐ ИКОНКА ПРОФИЛЯ -->
                        <button onclick="navigate('profile')" class="ml-1 w-10 h-10 rounded-full flex items-center justify-center text-sage-600 bg-sage-50 hover:bg-sage-100 hover:scale-105 transition-all shadow-sm border border-sage-200" title="Личный кабинет">
                            <i class="fas fa-user text-lg"></i>
                        </button>
                    </div>
                </div>
            </div>
        </header>
    `;
}

function renderLoginPage() {
    return `
        <div class="min-h-screen flex items-center justify-center p-4">
            <div class="relative w-full max-w-md z-10 fade-in">
                <div class="cyber-card p-8">
                    <div class="text-center mb-8">
                        <div class="inline-flex items-center justify-center w-16 h-16 bg-sage-100 rounded-2xl mb-4 mx-auto"><i class="fas fa-shield-alt text-sage-500 text-2xl"></i></div>
                        <h1 class="text-2xl font-bold mb-2 text-ink">Вход в систему</h1>
                        <p class="text-mute text-sm">Доступ к платформе тренировки</p>
                    </div>
                    <form id="loginForm" class="space-y-5">
                        <div id="loginError" class="hidden bg-rose-50 border border-rose-200 text-rose-500 p-3 rounded-lg text-sm"></div>
                        <div class="space-y-2">
                            <label class="block text-sm font-medium text-ink">Имя пользователя или Email</label>
                            <div class="relative">
                                <input type="text" id="loginUsername" class="w-full px-4 py-3 pl-10 bg-white border border-cream-300 rounded-lg focus:border-sage-400 focus:ring-2 focus:ring-sage-200 outline-none transition text-ink placeholder-mute" placeholder="username или you@example.com" autocomplete="username" required />
                                <i class="fas fa-user absolute left-3 top-3.5 text-mute"></i>
                            </div>
                        </div>
                        <div class="space-y-2">
                            <div class="flex justify-between items-center">
                                <label class="block text-sm font-medium text-ink">Пароль</label>
                                <a href="#" onclick="navigate('forgot-password')" class="text-xs text-sage-600 hover:underline">Забыли пароль?</a>
                            </div>
                            <div class="relative">
                                <input type="password" id="loginPassword" class="w-full px-4 py-3 pl-10 bg-white border border-cream-300 rounded-lg focus:border-sage-400 focus:ring-2 focus:ring-sage-200 outline-none transition text-ink placeholder-mute" placeholder="••••••••" autocomplete="current-password" required />
                                <i class="fas fa-lock absolute left-3 top-3.5 text-mute"></i>
                            </div>
                        </div>
                        <button type="submit" class="w-full py-3 neon-button flex items-center justify-center space-x-2"><i class="fas fa-sign-in-alt"></i><span>Войти</span></button>
                        <div class="text-center pt-4 border-t border-cream-200">
                            <p class="text-mute text-sm">Нет аккаунта? <a href="#" onclick="navigate('register')" class="text-sage-600 font-medium hover:text-sage-700 transition-colors">Зарегистрируйтесь</a></p>
                        </div>
                    </form>
                </div>
            </div>
        </div>
    `;
}

function renderRegisterPage() {
    return `
        <div class="min-h-screen flex items-center justify-center p-4">
            <div class="relative w-full max-w-md z-10 fade-in">
                <div class="cyber-card p-8">
                    <div class="text-center mb-8">
                        <div class="inline-flex items-center justify-center w-16 h-16 bg-lavender-100 rounded-2xl mb-4 mx-auto"><i class="fas fa-user-plus text-lavender-600 text-2xl"></i></div>
                        <h1 class="text-2xl font-bold mb-2 text-ink">Регистрация</h1>
                        <p class="text-mute text-sm">Создание аккаунта</p>
                    </div>
                    <form id="registerForm" class="space-y-5">
                        <div id="registerError" class="hidden bg-rose-50 border border-rose-200 text-rose-500 p-3 rounded-lg text-sm"></div>
                        <div class="space-y-2">
                            <label class="block text-sm font-medium text-ink">Имя пользователя</label>
                            <div class="relative">
                                <input type="text" id="registerUsername" class="w-full px-4 py-3 pl-10 bg-white border border-cream-300 rounded-lg focus:border-lavender-400 focus:ring-2 focus:ring-lavender-200 outline-none transition text-ink placeholder-mute" placeholder="username" autocomplete="username" required />
                                <i class="fas fa-user-tag absolute left-3 top-3.5 text-mute"></i>
                            </div>
                        </div>
                        <div class="space-y-2">
                            <label class="block text-sm font-medium text-ink">Email</label>
                            <div class="relative">
                                <input type="email" id="registerEmail" class="w-full px-4 py-3 pl-10 bg-white border border-cream-300 rounded-lg focus:border-lavender-400 focus:ring-2 focus:ring-lavender-200 outline-none transition text-ink placeholder-mute" placeholder="you@example.com" autocomplete="email" required />
                                <i class="fas fa-envelope absolute left-3 top-3.5 text-mute"></i>
                            </div>
                            <p class="text-xs text-mute">На этот адрес придёт ссылка для восстановления пароля.</p>
                        </div>
                        <div class="space-y-2">
                            <label class="block text-sm font-medium text-ink">Пароль</label>
                            <div class="relative">
                                <input type="password" id="registerPassword" class="w-full px-4 py-3 pl-10 bg-white border border-cream-300 rounded-lg focus:border-lavender-400 focus:ring-2 focus:ring-lavender-200 outline-none transition text-ink placeholder-mute" placeholder="минимум 6 символов" autocomplete="new-password" required />
                                <i class="fas fa-lock absolute left-3 top-3.5 text-mute"></i>
                            </div>
                        </div>
                        <div class="space-y-2">
                            <label class="block text-sm font-medium text-ink">Подтверждение пароля</label>
                            <div class="relative">
                                <input type="password" id="registerConfirmPassword" class="w-full px-4 py-3 pl-10 bg-white border border-cream-300 rounded-lg focus:border-lavender-400 focus:ring-2 focus:ring-lavender-200 outline-none transition text-ink placeholder-mute" placeholder="повторите пароль" autocomplete="new-password" required />
                                <i class="fas fa-redo absolute left-3 top-3.5 text-mute"></i>
                            </div>
                        </div>
                        <button type="submit" class="w-full py-3 btn-lavender flex items-center justify-center space-x-2"><i class="fas fa-user-plus"></i><span>Создать аккаунт</span></button>
                        <div class="text-center pt-4 border-t border-cream-200">
                            <p class="text-mute text-sm">Уже есть аккаунт? <a href="#" onclick="navigate('login')" class="text-sage-600 font-medium hover:text-sage-700 transition-colors">Войдите</a></p>
                        </div>
                    </form>
                </div>
            </div>
        </div>
    `;
}

// ⭐ НОВАЯ СТРАНИЦА: Восстановление пароля (ввод почты)
function renderForgotPasswordPage() {
    return `
        <div class="min-h-screen flex items-center justify-center p-4">
            <div class="relative w-full max-w-md z-10 fade-in">
                <div class="cyber-card p-8">
                    <div class="text-center mb-8">
                        <div class="inline-flex items-center justify-center w-16 h-16 bg-yellow-100 rounded-2xl mb-4 mx-auto"><i class="fas fa-key text-yellow-600 text-2xl"></i></div>
                        <h1 class="text-2xl font-bold mb-2 text-ink">Восстановление пароля</h1>
                        <p class="text-mute text-sm">Введите email, указанный при регистрации</p>
                    </div>
                    <form id="forgotPasswordForm" class="space-y-5">
                        <div id="forgotError" class="hidden bg-rose-50 border border-rose-200 text-rose-500 p-3 rounded-lg text-sm"></div>
                        <div id="forgotSuccess" class="hidden bg-sage-50 border border-sage-200 text-sage-600 p-3 rounded-lg text-sm"></div>
                        <div class="space-y-2">
                            <label class="block text-sm font-medium text-ink">Email</label>
                            <div class="relative">
                                <input type="email" id="forgotEmail" class="w-full px-4 py-3 pl-10 bg-white border border-cream-300 rounded-lg focus:border-sage-400 outline-none transition text-ink" placeholder="you@example.com" autocomplete="email" required />
                                <i class="fas fa-envelope absolute left-3 top-3.5 text-mute"></i>
                            </div>
                        </div>
                        <button type="submit" class="w-full py-3 neon-button flex items-center justify-center space-x-2"><i class="fas fa-paper-plane"></i><span>Отправить ссылку</span></button>
                        <div class="text-center pt-4 border-t border-cream-200">
                            <p class="text-mute text-sm">Вспомнили? <a href="#" onclick="navigate('login')" class="text-sage-600 font-medium hover:text-sage-700 transition-colors">Войти</a></p>
                        </div>
                    </form>
                </div>
            </div>
        </div>
    `;
}

// ⭐ НОВАЯ СТРАНИЦА: Сброс пароля (ввод нового пароля)
function renderResetPasswordPage() {
    return `
        <div class="min-h-screen flex items-center justify-center p-4">
            <div class="relative w-full max-w-md z-10 fade-in">
                <div class="cyber-card p-8">
                    <div class="text-center mb-8">
                        <div class="inline-flex items-center justify-center w-16 h-16 bg-sage-100 rounded-2xl mb-4 mx-auto"><i class="fas fa-lock text-sage-600 text-2xl"></i></div>
                        <h1 class="text-2xl font-bold mb-2 text-ink">Новый пароль</h1>
                        <p class="text-mute text-sm">Придумайте новый пароль для входа</p>
                    </div>
                    <form id="resetPasswordForm" class="space-y-5">
                        <div id="resetError" class="hidden bg-rose-50 border border-rose-200 text-rose-500 p-3 rounded-lg text-sm"></div>
                        <div id="resetSuccess" class="hidden bg-sage-50 border border-sage-200 text-sage-600 p-3 rounded-lg text-sm"></div>
                        <div class="space-y-2">
                            <label class="block text-sm font-medium text-ink">Новый пароль</label>
                            <div class="relative">
                                <input type="password" id="resetNewPassword" class="w-full px-4 py-3 pl-10 bg-white border border-cream-300 rounded-lg focus:border-sage-400 outline-none transition text-ink" placeholder="минимум 6 символов" autocomplete="new-password" required />
                                <i class="fas fa-lock absolute left-3 top-3.5 text-mute"></i>
                            </div>
                        </div>
                        <div class="space-y-2">
                            <label class="block text-sm font-medium text-ink">Подтвердите пароль</label>
                            <div class="relative">
                                <input type="password" id="resetConfirmPassword" class="w-full px-4 py-3 pl-10 bg-white border border-cream-300 rounded-lg focus:border-sage-400 outline-none transition text-ink" placeholder="повторите пароль" autocomplete="new-password" required />
                                <i class="fas fa-redo absolute left-3 top-3.5 text-mute"></i>
                            </div>
                        </div>
                        <button type="submit" class="w-full py-3 neon-button flex items-center justify-center space-x-2"><i class="fas fa-save"></i><span>Сохранить пароль</span></button>
                        <div class="text-center pt-4 border-t border-cream-200">
                            <p class="text-mute text-sm">Вернуться на <a href="#" onclick="navigate('login')" class="text-sage-600 font-medium hover:text-sage-700 transition-colors">страницу входа</a></p>
                        </div>
                    </form>
                </div>
            </div>
        </div>
    `;
}

// ---- ГЛАВНАЯ (С БАЛАНСОМ) ----
function renderMiniQuizCard() {
    const mq = state.homeState.miniQuiz;
    if (!mq || !mq.questions.length) return '';
    
    if (mq.isComplete) {
        return `
            <div class="mini-quiz-card fade-in h-full flex flex-col justify-center items-center text-center">
                <div class="w-20 h-20 rounded-full bg-sage-100 flex items-center justify-center mb-4"><i class="fas fa-trophy text-sage-500 text-3xl"></i></div>
                <div class="mini-quiz-score mb-4"><i class="fas fa-star"></i>${mq.score} / ${mq.questions.length} правильно</div>
                <p class="text-ink text-sm leading-relaxed mb-6 max-w-sm">${mq.score >= 8 ? 'Идеально! 🎉 Ты явно в форме.' : mq.score >= 5 ? 'Хороший результат — есть куда расти.' : 'Не беда! С тренировкой всё наверстаем.'}</p>
                <button onclick="restartMiniQuiz()" class="btn-primary w-full max-w-xs"><i class="fas fa-redo mr-2"></i>Пройти ещё раз</button>
            </div>
        `;
    }
    
    const idx = mq.currentIdx;
    const q = mq.questions[idx];
    const answered = mq.answers[idx] !== null;
    const progress = ((idx + 1) / mq.questions.length) * 100;
    
    return `
        <div class="mini-quiz-card fade-in h-full flex flex-col">
            <div class="flex items-center justify-between mb-2">
                <div class="daily-label"><i class="fas fa-bolt"></i>Быстрый квиз</div>
                <div class="mini-quiz-score">${idx + 1} / ${mq.questions.length}</div>
            </div>
            <div class="w-full bg-cream-200 rounded-full h-1.5 mb-4"><div class="h-1.5 rounded-full bg-lav-400 transition-all" style="width:${progress}%"></div></div>
            
            <div class="mini-quiz-question">${q.q}</div>
            
            <div class="grid sm:grid-cols-2 gap-3 mt-auto">
                ${q.options.map((opt, oi) => {
                    let cls = '';
                    if (answered) { cls = 'disabled'; if (oi === q.correct) cls += ' correct'; else if (oi === mq.answers[idx]) cls += ' incorrect'; }
                    return `<div class="mini-quiz-option ${cls}" onclick="${answered ? '' : `answerMiniQuiz(${oi})`}"><div class="letter">${String.fromCharCode(65 + oi)}</div><div class="flex-1">${opt}</div></div>`;
                }).join('')}
            </div>
            
            <div class="flex gap-1 mt-6 justify-center flex-wrap">
                ${mq.answers.map((a, i) => {
                    let color = 'var(--cream-300)';
                    if (a !== null) color = a === mq.questions[i].correct ? 'var(--sage-400)' : 'var(--rose-400)';
                    else if (i === idx) color = 'var(--lav-400)';
                    return `<div class="w-2.5 h-2.5 rounded-full transition-all" style="background:${color}"></div>`;
                }).join('')}
            </div>
        </div>
    `;
}

function renderMiniStats() {
    const avg = state.userProgress.averageScore || 0;
    const questionsCount = state.userProgress.totalQuestions || 0;
    const topicsCount = Object.keys(state.userProgress.topicScores).filter(k => (state.userProgress.topicScores[k].attempts || 0) > 0).length;
    const currentRank = getRank(state.userProgress.xp || 0);
    const nextRank = getNextRank(state.userProgress.xp || 0);
    
    let progressToNext = 0;
    if (nextRank) {
        const diff = nextRank.minXp - currentRank.minXp;
        const current = (state.userProgress.xp || 0) - currentRank.minXp;
        progressToNext = Math.min(100, Math.max(0, (current / diff) * 100));
    } else {
        progressToNext = 100;
    }

    return `
        <div class="cyber-card p-5">
            <div class="flex items-center justify-between mb-3">
                <h3 class="font-bold text-ink flex items-center"><i class="fas fa-chart-line text-sage-500 mr-2"></i>Твой прогресс</h3>
                <span class="rank-badge ${currentRank.bg} ${currentRank.color}" style="font-size:11px; padding:4px 8px;"><i class="${currentRank.icon}"></i> ${currentRank.name}</span>
            </div>
            
            <div class="mb-4">
                <div class="flex justify-between text-xs mb-1">
                    <span class="text-mute">${state.userProgress.xp || 0} XP</span>
                    ${nextRank ? `<span class="text-mute">${nextRank.minXp} XP (${nextRank.name})</span>` : `<span class="text-mute">Максимум</span>`}
                </div>
                <div class="xp-bar-container"><div class="xp-bar-fill" style="width: ${progressToNext}%"></div></div>
            </div>

            <div class="space-y-2 mt-4">
                <div class="flex items-center justify-between text-sm"><span class="text-mute">Средний балл</span><span class="font-bold ${avg >= 80 ? 'text-sage-600' : avg >= 60 ? 'text-yellow-600' : 'text-ink'}">${state.userProgress.totalQuestions > 0 ? avg + '%' : '—'}</span></div>
                <div class="flex items-center justify-between text-sm"><span class="text-mute">Ответов дано</span><span class="font-bold text-ink">${questionsCount}</span></div>
                <div class="flex items-center justify-between text-sm"><span class="text-mute">Тем затронуто</span><span class="font-bold text-ink">${topicsCount} / ${topics.length}</span></div>
            </div>
        </div>
    `;
}

function renderActivityFeed() {
    const activity = state.userProgress.activity || [];
    if (activity.length === 0) return `<div class="cyber-card p-6 text-center"><div class="text-4xl mb-3">📋</div><h3 class="font-bold text-ink mb-1">Здесь появятся ответы</h3><p class="text-sm text-mute">Начни с быстрого квиза или темы</p></div>`;
    return `
        <div class="cyber-card p-5">
            <div class="flex items-center justify-between mb-4">
                <h3 class="font-bold text-ink flex items-center"><i class="fas fa-history text-lavender-500 mr-2"></i>Последние ответы</h3>
                <button onclick="navigate('results')" class="text-xs text-sage-600 font-semibold hover:text-sage-700">Все →</button>
            </div>
            <div class="activity-feed">
                ${activity.slice(0, 5).map(a => {
                    const scoreClass = a.score >= 80 ? 'good' : a.score >= 60 ? 'mid' : 'low';
                    const dotColor = a.score >= 80 ? 'var(--sage-400)' : a.score >= 60 ? 'var(--yellow-500)' : 'var(--rose-400)';
                    return `<div class="activity-item"><div class="dot" style="background:${dotColor}"></div><div class="flex-1 min-w-0"><div class="text-xs font-semibold text-sage-600 uppercase tracking-wide">${a.topicTitle}</div><div class="text-xs text-mute truncate mt-0.5">${escapeHtml(a.question)}</div></div><div class="score ${scoreClass}">${a.score}%</div></div>`;
                }).join('')}
            </div>
        </div>
    `;
}

function renderTopicProgressCard(topic) {
    const prog = state.userProgress.topicScores[topic.id] || { lastScore: 0, bestScore: 0, attempts: 0 };
    const scoreColor = prog.lastScore >= 80 ? 'text-sage-600' : prog.lastScore >= 60 ? 'text-yellow-600' : prog.lastScore > 0 ? 'text-rose-500' : 'text-mute';
    const answered = prog.answersCount || prog.attempts || 0;
    const totalQs = getAllTopicQuestions(topic.id).length;
    
    return `
        <div class="topic-progress-card" onclick="openQuestionSelection('${topic.id}')">
            <div>
                <div class="flex items-start gap-3 mb-3">
                    <div class="icon-wrap ${topic.color}"><i class="${topic.icon}"></i></div>
                    <div class="flex-1 min-w-0">
                        <h3 class="font-semibold text-ink text-sm leading-tight">${topic.title}</h3>
                        <p class="text-xs text-mute mt-0.5">${totalQs} вопросов</p>
                    </div>
                </div>
                <p class="text-xs text-mute mb-3 leading-relaxed">${topic.description}</p>
                <div class="flex justify-between text-xs mb-1.5">
                    <span class="text-mute">${answered > 0 ? `Отвечено: ${answered} · Лучший: ${prog.bestScore}%` : 'Не начато'}</span>
                    <span class="font-bold ${scoreColor}">${answered > 0 ? prog.lastScore + '%' : '—'}</span>
                </div>
                <div class="topic-progress-bar"><div class="topic-progress-fill" style="width: ${prog.lastScore || 0}%"></div></div>
            </div>
        </div>
    `;
}

function renderHomePage() {
    ensureHomeState();
    const userName = state.currentUser || 'друг';
    const streak = state.userProgress.streak || 0;

    return `
        <div class="fade-in w-full px-4 xl:px-6 2xl:px-8 py-6">
            <div class="hero-greeting mb-6">
                <div class="flex items-start justify-between flex-wrap gap-4 mb-6 relative">
                    <div class="relative">
                        <h1 class="greeting-title">${getGreeting()}, ${escapeHtml(userName)}! 👋</h1>
                        <p class="greeting-sub">Готов прокачать навыки? Начни с быстрого квиза или выбери тему.</p>
                    </div>
                    ${streak > 0 ? `<div class="streak-badge"><i class="fas fa-fire"></i>${streak} ${getDayWord(streak)} подряд</div>` : ''}
                </div>
                <div class="flex flex-wrap gap-3 relative">
                    <button onclick="startRandomInterview()" class="btn-primary"><i class="fas fa-dice mr-2"></i>Случайная тема</button>
                    <button onclick="navigate('topics')" class="btn-ghost"><i class="fas fa-layer-group mr-2"></i>Все темы</button>
                </div>
            </div>

            <div class="grid lg:grid-cols-3 gap-4 mb-6">
                <div class="lg:col-span-2">
                    ${renderMiniQuizCard()}
                </div>
                <div class="space-y-4">
                    ${renderMiniStats()}
                    ${renderActivityFeed()}
                </div>
            </div>

            <div class="grid lg:grid-cols-2 gap-4 mb-6">
                <div class="cyber-card p-6">
                    <h2 class="text-lg font-bold text-ink mb-3 flex items-center"><i class="fas fa-search text-sage-500 mr-2"></i>Поиск по всем вопросам</h2>
                    <div class="search-bar">
                        <i class="fas fa-search"></i>
                        <input id="questionSearch" type="text" class="search-input" placeholder="Например: XSS, RSA, Kerberos, ARP…" value="${escapeHtml(state.homeState.searchQuery || '')}" oninput="handleSearchInput(event)">
                    </div>
                    <div id="searchResults" class="search-results" style="display:none"></div>
                </div>
                ${renderLeaderboard()}
            </div>

            <div>
                <h2 class="text-2xl font-bold text-ink mb-4 flex items-center"><i class="fas fa-layer-group text-sage-500 mr-3"></i>Темы тренировок</h2>
                <div class="grid sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    ${topics.map(renderTopicProgressCard).join('')}
                </div>
            </div>
        </div>
    `;
}

// ---- ТЕМЫ ----
function renderTopicsPage() {
    return `
        <div class="w-full px-4 xl:px-6 2xl:px-8 py-8 fade-in">
            <div class="flex flex-col md:flex-row md:items-center justify-between mb-8 gap-4">
                <div>
                    <h1 class="text-3xl font-bold text-ink mb-2">Выберите тему собеседования</h1>
                    <p class="text-mute">8 направлений кибербезопасности, более 400 вопросов</p>
                </div>
                <button onclick="startRandomInterview()" class="btn-ghost shrink-0"><i class="fas fa-dice mr-2 text-sage-500"></i>Случайная тема</button>
            </div>
            <div class="grid sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                ${topics.map(topic => `
                    <div class="cyber-card p-6 cursor-pointer group" onclick="openQuestionSelection('${topic.id}')">
                        <div class="flex items-start gap-4">
                            <div class="w-12 h-12 rounded-xl ${topic.color} flex items-center justify-center shrink-0"><i class="${topic.icon} text-xl"></i></div>
                            <div class="flex-1 min-w-0">
                                <h3 class="text-lg font-semibold text-ink mb-1 group-hover:text-sage-600 transition-colors">${topic.title}</h3>
                                <p class="text-sm text-mute mb-3">${topic.description}</p>
                                <div class="flex items-center text-xs font-medium text-mute"><i class="fas fa-list-ul mr-1.5"></i> ${getAllTopicQuestions(topic.id).length} вопросов</div>
                            </div>
                        </div>
                    </div>
                `).join('')}
            </div>
        </div>
    `;
}

// ---- ВЫБОР ВОПРОСОВ ----
function renderQuestionSelectionPage() {
    const topic = topics.find(t => t.id === state.currentTopic) || topics[0];
    const allQuestions = state.currentTopicQuestions;
    const selectedCount = state.selectedQuestionIndices.length;
    const hasSelection = selectedCount > 0;

    const counts = { all: 0, easy: 0, medium: 0, hard: 0, expert: 0 };
    getAllTopicQuestions(topic.id).forEach(q => { counts.all++; counts[q.difficulty]++; });

    return `
        <div class="w-full px-4 xl:px-6 2xl:px-8 py-8 fade-in">
            <div class="mb-8">
                <div class="flex items-center text-mute text-sm mb-4">
                    <a href="#" onclick="navigate('topics')" class="hover:text-sage-600 transition-colors">Темы</a>
                    <i class="fas fa-chevron-right mx-2 text-xs"></i>
                    <span class="text-ink">${topic.title}</span>
                </div>
                <h1 class="text-3xl font-bold mb-2 text-ink">Выберите вопросы для тренировки</h1>
                <p class="text-mute">Тема: <span class="font-semibold text-ink">${topic.title}</span>. Отфильтруйте по сложности.</p>
                
                <div class="flex flex-wrap gap-2 mt-4">
                    ${topic.subtopics.map((s, i) => `<button type="button" class="chip chip--lavender" onclick="openSubtopicQuiz(${i})" title="Тест по подтеме">${escapeHtml(s)} <i class="fas fa-bullseye"></i></button>`).join('')}
                </div>
            </div>

            <div class="difficulty-tabs">
                <button class="difficulty-tab ${state.selectedDifficulty === 'all' ? 'active' : ''}" onclick="setDifficultyFilter('all')">Все <span class="text-xs opacity-60">(${counts.all})</span></button>
                <button class="difficulty-tab easy ${state.selectedDifficulty === 'easy' ? 'active' : ''}" onclick="setDifficultyFilter('easy')"><div class="dot"></div> Easy <span class="text-xs opacity-60">(${counts.easy})</span></button>
                <button class="difficulty-tab medium ${state.selectedDifficulty === 'medium' ? 'active' : ''}" onclick="setDifficultyFilter('medium')"><div class="dot"></div> Medium <span class="text-xs opacity-60">(${counts.medium})</span></button>
                <button class="difficulty-tab hard ${state.selectedDifficulty === 'hard' ? 'active' : ''}" onclick="setDifficultyFilter('hard')"><div class="dot"></div> Hard <span class="text-xs opacity-60">(${counts.hard})</span></button>
                <button class="difficulty-tab expert ${state.selectedDifficulty === 'expert' ? 'active' : ''}" onclick="setDifficultyFilter('expert')"><div class="dot"></div> Expert <span class="text-xs opacity-60">(${counts.expert})</span></button>
            </div>

            <div class="cyber-card p-5 mb-6 border border-sage-200 bg-sage-50/40">
                <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                    <div class="flex items-center gap-2">
                        <span class="text-lg font-semibold text-ink">Выбрано:</span>
                        <span class="text-2xl font-bold ${hasSelection ? 'text-sage-600' : 'text-mute'}">${selectedCount}</span>
                        <span class="text-mute">из ${allQuestions.length}</span>
                    </div>
                    <div class="flex flex-wrap items-center gap-3">
                        <button onclick="toggleSelectAll(true)" class="btn-ghost text-sm py-2 px-4"><i class="fas fa-check-double mr-2"></i>Выбрать все</button>
                        <button onclick="toggleSelectAll(false)" class="btn-ghost text-sm py-2 px-4"><i class="fas fa-times mr-2"></i>Снять все</button>
                        <button onclick="startSelectedInterview()" class="px-6 py-2 rounded-lg font-semibold flex items-center transition-all whitespace-nowrap ${hasSelection ? 'btn-primary' : 'bg-cream-200 text-mute cursor-not-allowed'}">
                            <i class="fas fa-play mr-2"></i>Начать (${selectedCount} ${getQuestionWord(selectedCount)})
                        </button>
                    </div>
                </div>
            </div>

            <div class="grid md:grid-cols-2 xl:grid-cols-3 gap-3 mb-8">
                ${allQuestions.map((q, index) => {
                    let badgeClass = q.difficulty === 'easy' ? 'badge-easy' : q.difficulty === 'medium' ? 'badge-medium' : q.difficulty === 'hard' ? 'badge-hard' : 'badge-expert';
                    let diffText = q.difficulty === 'easy' ? 'Easy' : q.difficulty === 'medium' ? 'Medium' : q.difficulty === 'hard' ? 'Hard' : 'Expert';
                    return `
                    <div class="cyber-card p-4 flex flex-col group ${state.selectedQuestionIndices.includes(index) ? 'border-sage-400 bg-sage-50' : ''}">
                        <label class="flex items-start gap-4 cursor-pointer">
                            <input type="checkbox" class="mt-1 w-5 h-5 text-sage-500 rounded border-cream-300 focus:ring-sage-400 cursor-pointer shrink-0" ${state.selectedQuestionIndices.includes(index) ? 'checked' : ''} onchange="toggleQuestionSelection(${index})">
                            <div class="flex-1 min-w-0">
                                <div class="flex items-center gap-2 mb-1">
                                    <span class="${badgeClass}">${diffText}</span>
                                    <span class="text-xs font-bold text-mute bg-cream-200 px-2 py-0.5 rounded">#${index + 1}</span>
                                </div>
                                <p class="text-ink leading-relaxed group-hover:text-sage-700 transition-colors">${q.text}</p>
                            </div>
                        </label>
                        <div class="mt-3 pl-9">
                            <button class="btn-sub-quiz" onclick="openSubQuizByIndex(${index})">
                                <i class="fas fa-bullseye"></i> Пройти тест (10 вопр.)
                            </button>
                        </div>
                    </div>
                    `;
                }).join('')}
            </div>

            <div class="flex justify-center pb-8">
                <button onclick="navigate('topics')" class="btn-ghost"><i class="fas fa-arrow-left mr-2"></i>Вернуться к темам</button>
            </div>
        </div>
    `;
}

function setDifficultyFilter(diff) {
    state.selectedDifficulty = diff;
    const all = getAllTopicQuestions(state.currentTopic);
    state.currentTopicQuestions = diff === 'all' ? all : all.filter(q => q.difficulty === diff);
    state.selectedQuestionIndices = [];
    renderApp();
}

// ---- МОДАЛКА ТЕСТА ----
function renderSubQuizModal() {
    if (!state.subQuizState.isOpen) return '';
    const sq = state.subQuizState;
    
    let content = '';
    if (sq.isFinished) {
        const perc = quizPercent(sq.score, sq.questions.length);
        content = `
            <div class="text-center py-6">
                <div class="w-20 h-20 rounded-full ${perc >= 70 ? 'bg-sage-100' : 'bg-rose-100'} flex items-center justify-center mx-auto mb-4">
                    <i class="fas fa-${perc >= 70 ? 'check-circle text-sage-500' : 'times-circle text-rose-500'} text-4xl"></i>
                </div>
                <h3 class="text-2xl font-bold text-ink mb-2">${sq.score / sq.questions.length >= 0.7 ? 'Отлично!' : 'Стоит повторить'}</h3>
                <p class="text-mute mb-6">Вы ответили правильно на ${sq.score} из ${sq.questions.length} вопросов.</p>
                <div class="flex gap-3 justify-center">
                    <button onclick="closeSubQuiz()" class="btn-ghost">Закрыть</button>
                    <button onclick="startInterviewFromQuiz()" class="btn-primary"><i class="fas fa-microphone mr-2"></i>${sq.sourceQuestion ? 'Ответить голосом' : 'К вопросам темы'}</button>
                </div>
            </div>
        `;
    } else {
        const q = sq.questions[sq.currentQuestion];
        const progress = ((sq.currentQuestion + 1) / sq.questions.length) * 100;
        content = `
            <div class="mb-4 flex items-center justify-between">
                <span class="text-sm font-bold text-mute">Вопрос ${sq.currentQuestion + 1} из ${sq.questions.length}</span>
                <span class="text-sm font-bold text-lav-600">${sq.score} правильных</span>
            </div>
            <div class="w-full bg-cream-200 rounded-full h-1.5 mb-6"><div class="h-1.5 rounded-full bg-lav-400 transition-all" style="width:${progress}%"></div></div>
            <h3 class="text-lg font-bold text-ink mb-6">${q.q}</h3>
            <div class="space-y-3">
                ${q.options.map((opt, idx) => `
                    <div class="quiz-option ${sq.selected === null ? '' : 'disabled' + (idx === q.correct ? ' correct' : idx === sq.selected ? ' incorrect' : '')}" onclick="${sq.selected === null ? `answerSubQuiz(${idx})` : ''}">
                        <div class="quiz-option-letter">${String.fromCharCode(65 + idx)}</div>
                        <div class="flex-1">${opt}</div>
                    </div>
                `).join('')}
            </div>
        `;
    }

    return `
        <div class="modal-overlay ${sq.isOpen ? 'active' : ''}" onclick="if(event.target === this) closeSubQuiz()">
            <div class="modal-content">
                <div class="modal-header">
                    <div class="modal-title">🎯 ${escapeHtml(sq.title)}</div>
                    <button class="modal-close" onclick="closeSubQuiz()">&times;</button>
                </div>
                <div class="modal-body">
                    ${content}
                </div>
            </div>
        </div>
    `;
}

// ---- ИНТЕРВЬЮ ----
function renderInterviewPage() {
    const topic = topics.find(t => t.id === state.currentTopic) || topics[0];
    const topicQuestions = state.currentTopicQuestions;
    const currentQ = topicQuestions[state.currentQuestion];

    // Подсказки для экзамена
    const hintHtml = (typeof examHints !== 'undefined' && examHints[currentQ.text]) ? `
        <details class="hint-block mb-6" open>
            <summary class="cursor-pointer font-semibold text-ink flex items-center gap-2">
                <i class="fas fa-lightbulb text-yellow-500"></i>
                Что не забыть упомянуть (подсказка)
            </summary>
            <ul class="mt-3 space-y-1.5 text-sm text-mute list-disc list-inside">
                ${examHints[currentQ.text].map(h => `<li>${escapeHtml(h)}</li>`).join('')}
            </ul>
        </details>
    ` : '';

    const feedbackHtml = state.currentFeedback ? `
        <div class="cyber-card p-5 border-l-4 ${state.currentFeedback.score >= 80 ? 'border-sage-400' : state.currentFeedback.score >= 60 ? 'border-yellow-500' : 'border-rose-400'}">
            <div class="flex items-center justify-between mb-3">
                <h3 class="text-lg font-semibold text-ink">🤖 Анализ ответа</h3>
                <div class="text-2xl font-bold ${state.currentFeedback.score >= 80 ? 'text-sage-600' : state.currentFeedback.score >= 60 ? 'text-yellow-600' : 'text-rose-500'}">${state.currentFeedback.score}%</div>
            </div>
            <div class="mb-3"><p class="text-mute text-sm"><span class="font-medium">Ваш ответ:</span> «${escapeHtml(state.currentFeedback.answer)}»</p></div>
            <div class="mb-3 text-sm leading-relaxed"><p class="text-ink whitespace-pre-wrap">${escapeHtml(state.currentFeedback.feedback)}</p></div>
            ${state.currentFeedback.strengths && state.currentFeedback.strengths.length ? `<div class="mb-2"><p class="text-sage-600 text-sm font-medium">✅ Сильные стороны:</p><ul class="list-disc list-inside text-mute text-sm">${state.currentFeedback.strengths.map(s => `<li>${escapeHtml(s)}</li>`).join('')}</ul></div>` : ''}
            ${state.currentFeedback.improvements && state.currentFeedback.improvements.length ? `<div><p class="text-yellow-600 text-sm font-medium">📈 Что улучшить:</p><ul class="list-disc list-inside text-mute text-sm">${state.currentFeedback.improvements.map(i => `<li>${escapeHtml(i)}</li>`).join('')}</ul></div>` : ''}
        </div>
    ` : '';

    const statusBlock = state.isRecording ? `
        <div class="text-center">
            <div class="w-24 h-24 bg-rose-100 rounded-full flex items-center justify-center mx-auto mb-4 pulse-recording border-2 border-rose-200"><i class="fas fa-microphone text-rose-500 text-2xl"></i></div>
            <p class="text-lg font-semibold text-rose-500 mb-2">Идет запись ответа...</p>
            <p class="text-mute text-sm">Говорите чётко. После остановки текст будет проанализирован.</p>
        </div>
    ` : state.isTranscribing ? `
        <div class="text-center">
            <div class="w-24 h-24 bg-sage-100 rounded-full flex items-center justify-center mx-auto mb-4 border-2 border-sage-200"><i class="fas fa-spinner fa-spin text-sage-500 text-2xl"></i></div>
            <p class="text-lg font-semibold text-sage-600 mb-2">Распознавание речи...</p>
            <p class="text-mute text-sm">Отправляем аудио на сервер и получаем текст</p>
        </div>
    ` : `
        <div class="text-center">
            <div class="w-24 h-24 bg-cream-200 rounded-full flex items-center justify-center mx-auto mb-4 border-2 border-cream-300"><i class="fas fa-microphone-alt text-mute text-2xl"></i></div>
            <p class="text-lg font-semibold text-ink mb-2">Готовы начать ответ?</p>
            <p class="text-mute text-sm">У вас есть 4 минуты на ответ. Нажмите кнопку ниже для начала записи</p>
        </div>
    `;

    const transcriptLabel = state.isRecording ? 'Черновик (живое распознавание):' : state.isTranscribing ? 'Распознаём через Whisper…' : 'Распознанный текст:';
    let transcriptStatus = currentTranscript || (state.isTranscribing ? (livePreviewText ? livePreviewText + ' (уточняется...)' : 'Распознавание...') : (state.isRecording ? (livePreviewText ? livePreviewText + ' ▍' : 'Идёт запись...') : '...'));
    const buttonLabel = state.isRecording ? '<i class="fas fa-stop mr-2"></i>Завершить запись' : state.isTranscribing ? '<i class="fas fa-spinner fa-spin mr-2"></i>Распознавание...' : '<i class="fas fa-microphone mr-2"></i>Начать ответ';

    let diffBadge = currentQ.difficulty === 'easy' ? 'badge-easy' : currentQ.difficulty === 'medium' ? 'badge-medium' : currentQ.difficulty === 'hard' ? 'badge-hard' : 'badge-expert';

    return `
        <div class="w-full px-4 xl:px-6 2xl:px-8 py-8 fade-in">
            <div class="mb-8">
                <div class="flex items-center text-mute text-sm mb-4">
                    <a href="#" onclick="navigate('topics')" class="hover:text-sage-600 transition-colors">Темы</a>
                    <i class="fas fa-chevron-right mx-2 text-xs"></i>
                    <span class="text-ink">${topic.title}</span>
                </div>
                <div class="flex justify-between items-center mb-4">
                    <div>
                        <h1 class="text-2xl font-bold mb-1 text-ink">${topic.title}</h1>
                        <p class="text-mute text-sm">Вопрос ${state.currentQuestion + 1} из ${topicQuestions.length}</p>
                    </div>
                    <div class="text-right">
                        <div id="timerDisplay" class="text-2xl font-bold ${state.timeLeft < 30 ? 'text-rose-500' : 'text-sage-600'} mb-1"><i class="fas fa-clock mr-2"></i>${formatTime(state.timeLeft)}</div>
                        <div class="text-mute text-xs">осталось времени</div>
                    </div>
                </div>
                <div class="w-full bg-cream-200 rounded-full h-2 mb-2"><div class="h-2 rounded-full bg-sage-400 transition-all duration-300" style="width: ${((state.currentQuestion + 1) / topicQuestions.length) * 100}%"></div></div>
                <div class="flex justify-between text-xs text-mute"><span>Прогресс</span><span>${Math.round(((state.currentQuestion + 1) / topicQuestions.length) * 100)}%</span></div>
            </div>

            <div class="cyber-card p-6 md:p-8 mb-8">
                <div class="flex items-start mb-6">
                    <div class="w-12 h-12 rounded-xl ${topic.color} flex items-center justify-center mr-4 shrink-0"><i class="${topic.icon} text-xl"></i></div>
                    <div>
                        <h2 class="text-xl font-semibold mb-1 text-ink flex items-center gap-2">Вопрос #${state.currentQuestion + 1} <span class="${diffBadge}">${currentQ.difficulty}</span></h2>
                        <p class="text-mute text-sm">Техническое собеседование</p>
                    </div>
                </div>
                <div class="bg-cream-50 rounded-lg p-6 mb-6 border border-cream-200"><p class="text-lg text-ink leading-relaxed">${currentQ.text}</p></div>

                ${hintHtml}

                <div class="grid lg:grid-cols-2 gap-6">
                    <div class="space-y-6">
                        ${statusBlock}
                        <div class="flex flex-wrap gap-4 justify-center">
                            <button onclick="toggleRecording()" class="neon-button ${state.isRecording ? 'danger-button' : ''} px-8 py-3 text-base" ${state.isTranscribing ? 'disabled' : ''}>${buttonLabel}</button>
                            <button onclick="nextQuestion()" class="btn-ghost px-8 py-3 text-base" ${state.isTranscribing ? 'disabled' : ''}>
                                ${state.currentQuestion < topicQuestions.length - 1 ? '<i class="fas fa-arrow-right mr-2"></i>Следующий вопрос' : '<i class="fas fa-flag-checkered mr-2"></i>Завершить'}
                            </button>
                        </div>
                    </div>
                    <div class="space-y-4">
                        <div id="liveTranscript" class="w-full bg-cream-50 rounded-lg p-4 text-left text-ink text-sm font-mono border border-cream-200 max-h-60 overflow-y-auto">
                            <div class="text-mute text-xs mb-1">${transcriptLabel}</div>
                            <div id="transcriptText" class="whitespace-pre-wrap break-words">${escapeHtml(transcriptStatus)}</div>
                        </div>
                        ${feedbackHtml}
                    </div>
                </div>
            </div>
        </div>
    `;
}

// ---- РЕЗУЛЬТАТЫ ----
function renderResultsPage() {
    const avg = state.userProgress.averageScore || 0;
    const totalTime = state.userProgress.totalTime || 0;
    const allAnswers = state.userProgress.answers || [];
    const filter = state.resultsFilter || 'all';
    const filtered = filter === 'all' ? allAnswers : allAnswers.filter(a => a.topicId === filter);
    const usedTopics = [...new Set(allAnswers.map(a => a.topicId))];

    return `
        <div class="w-full px-4 xl:px-6 2xl:px-8 py-8 fade-in">
            <div class="mb-10"><h1 class="text-3xl font-bold mb-2 text-ink">Результаты собеседований</h1><p class="text-mute">Все твои ответы и прогресс по темам</p></div>
            <div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-10">
                <div class="stat-mini"><div class="icon bg-sage-100 text-sage-600"><i class="fas fa-chart-line"></i></div><div><div class="value">${state.userProgress.totalQuestions > 0 ? avg + '%' : '—'}</div><div class="label">Средний балл</div></div></div>
                <div class="stat-mini"><div class="icon bg-lavender-100 text-lavender-600"><i class="fas fa-check-circle"></i></div><div><div class="value">${allAnswers.length}</div><div class="label">Всего ответов</div></div></div>
                <div class="stat-mini"><div class="icon bg-rose-100 text-rose-500"><i class="fas fa-clock"></i></div><div><div class="value">${totalTime}</div><div class="label">Минут практики</div></div></div>
                <div class="stat-mini"><div class="icon bg-yellow-100 text-yellow-600"><i class="fas fa-trophy"></i></div><div><div class="value">${usedTopics.length} / ${topics.length}</div><div class="label">Тем затронуто</div></div></div>
            </div>

            ${allAnswers.length > 0 ? `
            <div class="cyber-card p-4 mb-6">
                <div class="flex items-center gap-2 flex-wrap">
                    <span class="text-sm font-semibold text-ink mr-2">Фильтр:</span>
                    <button onclick="setResultsFilter('all')" class="px-3 py-1.5 rounded-lg text-sm font-medium transition ${filter === 'all' ? 'bg-sage-400 text-white' : 'bg-cream-200 text-mute hover:bg-cream-300'}">Все (${allAnswers.length})</button>
                    ${usedTopics.map(tid => {
                        const t = topics.find(x => x.id === tid); if (!t) return '';
                        const count = allAnswers.filter(a => a.topicId === tid).length;
                        return `<button onclick="setResultsFilter('${tid}')" class="px-3 py-1.5 rounded-lg text-sm font-medium transition ${filter === tid ? 'bg-sage-400 text-white' : 'bg-cream-200 text-mute hover:bg-cream-300'}">${t.title} (${count})</button>`;
                    }).join('')}
                </div>
            </div>
            ` : ''}

            <div class="cyber-card overflow-hidden mb-10">
                <div class="border-b border-cream-200 p-5 bg-cream-50 flex items-center justify-between flex-wrap gap-2">
                    <h3 class="text-lg font-semibold text-ink flex items-center"><i class="fas fa-history text-sage-500 mr-3"></i>История ответов ${filter !== 'all' ? `— ${(topics.find(t => t.id === filter) || {}).title || ''}` : ''}</h3>
                    <span class="text-sm text-mute">${filtered.length} ${getQuestionWord(filtered.length)}</span>
                </div>
                <div class="divide-y divide-cream-200 max-h-[75vh] overflow-y-auto">
                    ${filtered.length > 0 ? filtered.map((item) => `
                        <div class="p-5 hover:bg-cream-50 transition-colors">
                            <div class="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                                <div class="flex-1 min-w-0">
                                    <div class="flex items-center gap-2 mb-2 flex-wrap"><span class="chip chip--sage text-xs">${item.topicTitle || 'Тема'}</span><span class="text-xs text-mute">${formatDate(item.date)}</span></div>
                                    <div class="font-semibold text-ink mb-2 leading-snug">${escapeHtml(item.question)}</div>
                                    <div class="bg-cream-50 rounded-lg p-3 mb-3 border border-cream-200"><div class="text-xs font-semibold text-mute uppercase tracking-wide mb-1">Ответ:</div><p class="text-sm text-ink whitespace-pre-wrap break-words">${escapeHtml(item.answer)}</p></div>
                                    ${item.feedback ? `<p class="text-mute text-sm mb-3 italic whitespace-pre-wrap">${escapeHtml(item.feedback)}</p>` : ''}
                                    ${(item.strengths || []).length > 0 ? `<div class="flex flex-wrap gap-2 mb-2">${item.strengths.map(s => `<span class="chip chip--sage"><i class="fas fa-check"></i>${escapeHtml(s)}</span>`).join('')}</div>` : ''}
                                    ${(item.improvements || []).length > 0 ? `<div class="flex flex-wrap gap-2">${item.improvements.map(imp => `<span class="chip chip--yellow"><i class="fas fa-lightbulb"></i>${escapeHtml(imp)}</span>`).join('')}</div>` : ''}
                                </div>
                                <div class="flex flex-col items-end shrink-0">
                                    <div class="relative w-16 h-16 mb-2">
                                        <svg class="progress-ring w-16 h-16" viewBox="0 0 100 100"><circle class="progress-ring-circle" stroke-width="8" fill="transparent" r="45" cx="50" cy="50" style="stroke-dashoffset: ${283 - (283 * item.score) / 100}"></circle></svg>
                                        <div class="absolute inset-0 flex items-center justify-center"><span class="text-sm font-bold ${item.score >= 90 ? 'text-sage-600' : item.score >= 80 ? 'text-sage-500' : item.score >= 60 ? 'text-yellow-600' : 'text-rose-500'}">${item.score}%</span></div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    `).join('') : `<div class="p-10 text-center text-mute"><div class="text-5xl mb-3">📭</div><p class="text-sm">Пока нет ответов${filter !== 'all' ? ' по этой теме' : ''}.</p></div>`}
                </div>
            </div>
            <div class="flex flex-wrap gap-4">
                <button onclick="navigate('topics')" class="neon-button px-6 py-3"><i class="fas fa-redo mr-2"></i>Пройти ещё раз</button>
                <button onclick="startRandomInterview()" class="btn-ghost"><i class="fas fa-dice mr-2"></i>Случайная тема</button>
            </div>
        </div>
    `;
}

// ---- ПРОФИЛЬ (ЛИЧНЫЙ КАБИНЕТ) ----
function renderProfilePage() {
    const streak = state.userProgress.streak || 0;
    const answersCount = (state.userProgress.answers || []).length;
    const currentRank = getRank(state.userProgress.xp || 0);
    
    return `
        <div class="w-full px-4 xl:px-6 2xl:px-8 py-8 fade-in">
            <div class="mb-10"><h1 class="text-3xl font-bold mb-2 text-ink">Личный кабинет</h1><p class="text-mute">Управление аккаунтом и достижения</p></div>
            
            <div class="grid lg:grid-cols-2 gap-6 mb-8">
                <!-- Информация об аккаунте -->
                <div class="cyber-card p-6 flex flex-col">
                    <div class="flex items-center mb-6 flex-wrap gap-4">
                        <div class="w-16 h-16 rounded-2xl bg-sage-100 flex items-center justify-center"><i class="fas fa-user text-sage-600 text-2xl"></i></div>
                        <div class="flex-1 min-w-0">
                            <h2 class="text-xl font-bold text-ink">${escapeHtml(state.currentUser || 'Пользователь')}</h2>
                            <p class="text-mute text-sm">Участник CyberInterview.ai</p>
                            <div class="flex items-center gap-2 mt-2 flex-wrap">
                                <span class="rank-badge ${currentRank.bg} ${currentRank.color}"><i class="${currentRank.icon}"></i> ${currentRank.name} (${state.userProgress.xp || 0} XP)</span>
                                ${streak > 0 ? `<span class="chip chip--rose"><i class="fas fa-fire"></i>${streak} ${getDayWord(streak)} подряд</span>` : ''}
                            </div>
                        </div>
                    </div>
                    <div class="bg-cream-50 rounded-lg p-4 border border-cream-200 mt-auto">
                        <h3 class="font-semibold text-ink mb-2">Статистика</h3>
                        <div class="space-y-1 text-sm text-mute">
                            <p>Ответов дано: <span class="font-bold text-ink">${answersCount}</span></p>
                            <p>Средний балл: <span class="font-bold text-ink">${state.userProgress.averageScore || 0}%</span></p>
                        </div>
                    </div>
                </div>

                <!-- Блок смены пароля -->
                <div class="cyber-card p-6">
                    <h3 class="text-lg font-bold text-ink mb-4"><i class="fas fa-key text-sage-500 mr-2"></i>Смена пароля</h3>
                    <form id="changePasswordForm" class="space-y-4">
                        <div id="changePassError" class="hidden bg-rose-50 border border-rose-200 text-rose-500 p-3 rounded-lg text-sm"></div>
                        <div id="changePassSuccess" class="hidden bg-sage-50 border border-sage-200 text-sage-600 p-3 rounded-lg text-sm"></div>
                        
                        <div class="space-y-1">
                            <label class="block text-sm font-medium text-ink">Текущий пароль</label>
                            <input type="password" id="currentPassword" class="w-full px-4 py-2 bg-white border border-cream-300 rounded-lg focus:border-sage-400 outline-none transition text-ink" autocomplete="current-password" required />
                        </div>
                        <div class="space-y-1">
                            <label class="block text-sm font-medium text-ink">Новый пароль</label>
                            <input type="password" id="newPassword" class="w-full px-4 py-2 bg-white border border-cream-300 rounded-lg focus:border-sage-400 outline-none transition text-ink" autocomplete="new-password" required />
                        </div>
                        <button type="submit" class="w-full py-2 bg-sage-400 text-white rounded-lg hover:bg-sage-500 transition-colors font-medium">Обновить пароль</button>
                    </form>
                </div>
            </div>

            <div class="mb-8">
                <h2 class="text-2xl font-bold text-ink mb-4 flex items-center"><i class="fas fa-trophy text-sage-500 mr-3"></i>Достижения<span class="ml-3 text-sm font-normal text-mute">${state.achievements.unlocked.length} из ${achievementsList.length}</span></h2>
                <div class="grid grid-cols-2 md:grid-cols-4 2xl:grid-cols-5 gap-4">
                    ${achievementsList.map(ach => {
                        const isUnlocked = state.achievements.unlocked.includes(ach.id);
                        return `<div class="achievement-badge ${isUnlocked ? 'unlocked' : 'locked'}"><div class="achievement-icon"><i class="${ach.icon}"></i></div><div class="text-sm font-semibold text-ink mb-1">${ach.title}</div><div class="text-xs text-mute">${ach.desc}</div></div>`;
                    }).join('')}
                </div>
            </div>
            
            <div class="flex justify-center mt-10 border-t border-cream-200 pt-8">
                <button onclick="logout()" class="px-6 py-3 bg-white border border-rose-200 text-rose-500 rounded-lg hover:bg-rose-50 transition-all"><i class="fas fa-sign-out-alt mr-2"></i>Выйти из системы</button>
            </div>
        </div>
    `;
}

// ============ ЛОГИКА СМЕНЫ ПАРОЛЯ ============
async function handleChangePassword(e) {
    e.preventDefault();
    const currentPassword = document.getElementById('currentPassword').value;
    const newPassword = document.getElementById('newPassword').value;
    const errorDiv = document.getElementById('changePassError');
    const successDiv = document.getElementById('changePassSuccess');

    errorDiv.classList.add('hidden');
    successDiv.classList.add('hidden');

    try {
        const response = await fetch('/api/profile/change-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ currentPassword, newPassword })
        });
        const data = await response.json();

        if (response.ok) {
            successDiv.textContent = data.message;
            successDiv.classList.remove('hidden');
            document.getElementById('changePasswordForm').reset();
        } else {
            errorDiv.textContent = data.message || 'Ошибка смены пароля';
            errorDiv.classList.remove('hidden');
        }
    } catch (err) {
        errorDiv.textContent = 'Ошибка сети';
        errorDiv.classList.remove('hidden');
    }
}

// ============ TIMER ============
function updateTimerDisplay() {
    const timerEl = document.getElementById('timerDisplay'); if (!timerEl) return;
    timerEl.innerHTML = '<i class="fas fa-clock mr-2"></i>' + formatTime(state.timeLeft);
    if (state.timeLeft < 30) { timerEl.classList.remove('text-sage-600'); timerEl.classList.add('text-rose-500'); }
    else { timerEl.classList.remove('text-rose-500'); timerEl.classList.add('text-sage-600'); }
}

// ============ ЖИВОЕ ПРЕВЬЮ ============
function startPreviewRecognition() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) return;
    try {
        previewRecognition = new SpeechRecognition();
        previewRecognition.lang = 'ru-RU'; previewRecognition.continuous = true; previewRecognition.interimResults = true; previewRecognition.maxAlternatives = 1;
        previewRecognition.onresult = (event) => {
            let full = '';
            for (let i = 0; i < event.results.length; i++) full += event.results[i][0].transcript + ' ';
            livePreviewText = full.trim();
            const el = document.getElementById('transcriptText'); if (el) el.textContent = livePreviewText + ' ▍';
            const container = document.getElementById('liveTranscript'); if (container) container.scrollTop = container.scrollHeight;
        };
        previewRecognition.onerror = (e) => { if (e.error !== 'no-speech' && e.error !== 'aborted') console.warn('Live preview error:', e.error); };
        previewRecognition.onend = () => { if (state.isRecording && previewRecognition) { try { previewRecognition.start(); } catch (e) {} } };
        previewRecognition.start();
    } catch (e) { previewRecognition = null; }
}
function stopPreviewRecognition() {
    if (previewRecognition) { try { previewRecognition.onend = null; previewRecognition.onresult = null; previewRecognition.abort(); } catch (e) {} previewRecognition = null; }
}

// ============ ЛОГИКА ЗАПИСИ ============
function cleanupRecording() {
    recordingGeneration++; microphonePending = false;
    stopPreviewRecognition();
    if (mediaRecorder && mediaRecorder.state !== 'inactive') { try { mediaRecorder.onstop = null; mediaRecorder.stop(); } catch (e) {} }
    mediaRecorder = null; audioChunks = [];
    if (recordingStream) { try { recordingStream.getTracks().forEach(t => t.stop()); } catch (e) {} recordingStream = null; }
    if (recordingTimer) { clearInterval(recordingTimer); recordingTimer = null; }
}
function resetRecordingState() {
    currentTranscript = ''; currentAudioMime = ''; livePreviewText = ''; audioChunks = [];
    state.isRecording = false; state.isTranscribing = false;
}
function toggleRecording() { if (state.isTranscribing || microphonePending) return; if (!state.isRecording) startRecording(); else stopRecording(); }

async function startRecording() {
    if (state.isTranscribing || microphonePending || state.currentPage !== 'interview') return;
    cleanupRecording();
    const generation = recordingGeneration;
    microphonePending = true;
    currentTranscript = ''; currentAudioMime = ''; livePreviewText = ''; audioChunks = [];
    state.currentFeedback = null; state.timeLeft = 240;

    try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (generation !== recordingGeneration) { stream.getTracks().forEach(t => t.stop()); return; }
        microphonePending = false;
        recordingStream = stream;
        const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/ogg', 'audio/mp4', 'audio/wav'];
        let selectedMime = '';
        for (const t of preferredTypes) { if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(t)) { selectedMime = t; break; } }
        try { mediaRecorder = selectedMime ? new MediaRecorder(stream, { mimeType: selectedMime }) : new MediaRecorder(stream); } catch (e) { mediaRecorder = new MediaRecorder(stream); }
        currentAudioMime = mediaRecorder.mimeType || selectedMime || 'audio/webm';
        mediaRecorder.ondataavailable = (event) => { if (generation === recordingGeneration && event.data && event.data.size > 0) audioChunks.push(event.data); };
        mediaRecorder.onstop = async () => {
            if (generation !== recordingGeneration) return;
            if (recordingStream) { try { recordingStream.getTracks().forEach(t => t.stop()); } catch (e) {} recordingStream = null; }
            const blobType = currentAudioMime || 'audio/webm';
            const ext = getExtensionFromMime(blobType);
            const audioBlob = new Blob(audioChunks, { type: blobType });
            audioChunks = [];
            if (audioBlob.size < 1000) { state.isTranscribing = false; renderApp(); alert('Запись слишком короткая. Попробуйте ещё раз.'); return; }
            await transcribeAndEvaluate(audioBlob, ext, blobType, generation);
        };
        mediaRecorder.start();
        state.isRecording = true; state.isTranscribing = false;
        renderApp(); startPreviewRecognition();

        if (recordingTimer) clearInterval(recordingTimer);
        recordingTimer = setInterval(() => {
            if (!state.isRecording) return;
            if (state.timeLeft > 0) { state.timeLeft--; updateTimerDisplay(); if (state.timeLeft <= 0) stopRecording(); }
        }, 1000);
    } catch (err) {
        if (generation !== recordingGeneration) return;
        cleanupRecording();
        console.error('Ошибка доступа к микрофону:', err);
        state.isRecording = false; state.isTranscribing = false; renderApp();
        alert('Не удалось получить доступ к микрофону.');
    }
}

function stopRecording() {
    if (!state.isRecording) return;
    stopPreviewRecognition();
    state.isRecording = false; state.isTranscribing = true;
    if (recordingTimer) { clearInterval(recordingTimer); recordingTimer = null; }
    if (mediaRecorder && mediaRecorder.state === 'recording') { try { mediaRecorder.stop(); } catch (e) { state.isTranscribing = false; } }
    else { state.isTranscribing = false; }
    renderApp();
}

async function transcribeAndEvaluate(audioBlob, ext, mimeType, generation = recordingGeneration) {
    try {
        const formData = new FormData();
        formData.append('audio', audioBlob, `answer.${ext}`);
        const response = await fetch('/api/transcribe', { method: 'POST', body: formData });
        if (!response.ok) throw new Error(`Сервер вернул ${response.status}`);
        const data = await response.json();
        if (generation !== recordingGeneration) return;
        currentTranscript = (data.text || '').trim();
        if (!currentTranscript) { state.isTranscribing = false; renderApp(); alert('Не удалось распознать речь.'); return; }
        await sendAnswerToServer(generation);
    } catch (error) {
        if (generation !== recordingGeneration) return;
        console.error('Ошибка транскрибации:', error);
        state.isTranscribing = false; renderApp(); alert('Ошибка распознавания речи: ' + error.message);
    }
}

async function sendAnswerToServer(generation = recordingGeneration) {
    const currentQ = state.currentTopicQuestions[state.currentQuestion].text;
    const answerText = currentTranscript.trim();
    if (!answerText) { state.isTranscribing = false; renderApp(); return; }
    try {
        const response = await fetch('/api/evaluate', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ question: currentQ, answer: answerText })
        });
        if (!response.ok) throw new Error(`Сервер ответил с ошибкой ${response.status}`);
        const evalData = await response.json();
        if (generation !== recordingGeneration) return;
        if (!Number.isFinite(evalData.score)) throw new Error('Некорректная оценка сервера');
        evalData.score = Math.max(0, Math.min(100, Math.round(evalData.score)));
        evalData.strengths = Array.isArray(evalData.strengths) ? evalData.strengths : [];
        evalData.improvements = Array.isArray(evalData.improvements) ? evalData.improvements : [];
        state.results.push({ question: currentQ, answer: answerText, score: evalData.score, feedback: evalData.feedback, strengths: evalData.strengths || [], improvements: evalData.improvements || [] });
        state.currentFeedback = { answer: answerText, score: evalData.score, feedback: evalData.feedback, strengths: evalData.strengths || [], improvements: evalData.improvements || [] };

        const topic = topics.find(t => t.id === state.currentTopic);
        recordAnswer(state.currentTopic, topic ? topic.title : 'Тема', currentQ, answerText, evalData);

        state.userProgress.practiceSeconds = (state.userProgress.practiceSeconds ?? (state.userProgress.totalTime || 0) * 60) + (240 - state.timeLeft);
        state.userProgress.totalTime = Math.round(state.userProgress.practiceSeconds / 60);
        saveUserProgress(); syncUserStats();
        state.achievements.stats.totalQuestions++;
        if (evalData.score >= 80) { state.achievements.stats.consecutiveHighScores = (state.achievements.stats.consecutiveHighScores || 0) + 1; } else { state.achievements.stats.consecutiveHighScores = 0; }
        if (evalData.score === 100) state.achievements.stats.perfectScores++;
        if (240 - state.timeLeft <= 60) state.achievements.stats.fastAnswers = (state.achievements.stats.fastAnswers || 0) + 1;
        state.achievements.stats.bestScores.push(evalData.score);
        checkAndUnlockAchievements();
    } catch (error) {
        if (generation !== recordingGeneration) return;
        console.error('Ошибка при отправке ответа:', error);
        state.currentFeedback = { answer: answerText, score: 0, feedback: `Ошибка: ${error.message}.`, strengths: [], improvements: ['Повторите попытку позже'] };
    } finally {
        if (generation === recordingGeneration) { state.isTranscribing = false; renderApp(); }
    }
}

// ============ НАВИГАЦИЯ ============
function toggleQuestionSelection(index) {
    const idx = state.selectedQuestionIndices.indexOf(index);
    if (idx > -1) state.selectedQuestionIndices.splice(idx, 1); else state.selectedQuestionIndices.push(index);
    renderApp();
}
function toggleSelectAll(select) { state.selectedQuestionIndices = select ? state.currentTopicQuestions.map((_, i) => i) : []; renderApp(); }
function setResultsFilter(topicId) { state.resultsFilter = topicId; renderApp(); }

function startSelectedInterview() {
    if (state.selectedQuestionIndices.length === 0) { alert('Выберите хотя бы один вопрос.'); return; }
    state.currentTopicQuestions = shuffleArray([...state.selectedQuestionIndices.map(i => state.currentTopicQuestions[i])]);
    state.currentQuestion = 0; state.timeLeft = 240; state.results = []; state.currentFeedback = null;
    resetRecordingState(); navigate('interview', state.currentTopic);
}
function nextQuestion() {
    if (state.isRecording || state.isTranscribing || microphonePending) { alert('Дождитесь завершения обработки ответа.'); return; }
    if (state.currentQuestion < state.currentTopicQuestions.length - 1) {
        state.currentQuestion++; state.timeLeft = 240; resetRecordingState(); cleanupRecording(); state.currentFeedback = null; renderApp();
    } else {
        if (!state.results.length) { navigate('results'); return; }
        state.userProgress.totalInterviews = (state.userProgress.totalInterviews || 0) + 1;
        saveUserProgress(); syncUserStats();
        state.achievements.stats.totalInterviews++;
        if (!state.achievements.stats.topicsCompleted.includes(state.currentTopic)) state.achievements.stats.topicsCompleted.push(state.currentTopic);
        checkAndUnlockAchievements();
        navigate('results');
    }
}
function startInterview(topicId) {
    cleanupRecording(); resetRecordingState();
    state.currentTopic = topicId;
    state.currentTopicQuestions = getAllTopicQuestions(topicId);
    state.currentQuestion = 0; state.timeLeft = 240; state.results = []; state.currentFeedback = null;
    navigate('interview', topicId);
}
function openQuestionSelection(topicId) {
    cleanupRecording(); resetRecordingState();
    state.currentTopic = topicId;
    state.currentTopicQuestions = getAllTopicQuestions(topicId);
    state.selectedQuestionIndices = []; state.selectedDifficulty = 'all';
    state.currentQuestion = 0; state.timeLeft = 240; state.results = []; state.currentFeedback = null;
    navigate('select-questions', topicId);
}
function startRandomInterview() {
    if (!topics || topics.length === 0) return;
    startInterview(topics[Math.floor(Math.random() * topics.length)].id);
}

function navigate(page, topicId = null) {
    // Разрешаем заход на страницы авторизации без входа в систему
    if (!state.isAuthenticated && !['login', 'register', 'forgot-password', 'reset-password'].includes(page)) { page = 'login'; topicId = null; }
    
    state.subQuizState.isOpen = false;
    if (state.isRecording || state.isTranscribing) { cleanupRecording(); state.isRecording = false; state.isTranscribing = false; }
    cleanupRecording();
    
    const url = topicId ? `#${page}/${topicId}` : `#${page}`;
    window.history.pushState({ page, topicId }, '', url);
    state.currentPage = page;
    
    if (page === 'home') {
        loadLeaderboard();
    }
    
    if (topicId) {
        state.currentTopic = topicId;
        if (page === 'select-questions' && questions[topicId]) {
            state.currentTopicQuestions = getAllTopicQuestions(topicId);
            state.selectedQuestionIndices = [];
            state.selectedDifficulty = 'all';
        }
    }

    renderApp();
    
    if (page === 'login' || page === 'register') {
        setTimeout(() => {
            const form = document.getElementById(page === 'login' ? 'loginForm' : 'registerForm');
            if (form) {
                form.removeEventListener('submit', page === 'login' ? handleLogin : handleRegister);
                form.addEventListener('submit', page === 'login' ? handleLogin : handleRegister);
            }
        }, 100);
    }
}

async function handleLogin(e) {
    e.preventDefault();
    // ⭐ Обрезаем пробелы — пользователь может ввести username ИЛИ email
    const identifier = document.getElementById('loginUsername').value.trim();
    const result = await login(identifier, document.getElementById('loginPassword').value);
    const errorDiv = document.getElementById('loginError');
    if (result.success) {
        state.isAuthenticated = true; state.currentUser = result.data.username; state.userId = result.data.userId;
        
        await loadUserProgress();
        await loadAchievements();
        await loadLeaderboard();
        
        updateStreak(); syncUserStats(); ensureHomeState();
        checkAndUnlockAchievements();
        navigate('home');
    } else {
        errorDiv.textContent = result.error || 'Ошибка входа'; errorDiv.classList.remove('hidden');
    }
}

async function handleRegister(e) {
    e.preventDefault();
    const username = document.getElementById('registerUsername').value.trim();
    const emailRaw = document.getElementById('registerEmail').value.trim();
    const password = document.getElementById('registerPassword').value;
    const confirmPassword = document.getElementById('registerConfirmPassword').value;
    const errorDiv = document.getElementById('registerError');

    errorDiv.classList.add('hidden');

    // ⭐ Клиентская валидация email (сервер тоже проверяет)
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(emailRaw)) {
        errorDiv.textContent = 'Введите корректный email';
        errorDiv.classList.remove('hidden');
        return;
    }
    if (password !== confirmPassword) {
        errorDiv.textContent = 'Пароли не совпадают';
        errorDiv.classList.remove('hidden');
        return;
    }
    if (password.length < 6) {
        errorDiv.textContent = 'Пароль должен содержать минимум 6 символов';
        errorDiv.classList.remove('hidden');
        return;
    }

    // ⭐ Отправляем email в нижнем регистре (сервер тоже нормализует, это подстраховка)
    const result = await register(username, emailRaw.toLowerCase(), password);
    if (result.success) { alert('Регистрация успешна! Теперь войдите в систему.'); navigate('login'); }
    else { errorDiv.textContent = result.error || 'Ошибка регистрации'; errorDiv.classList.remove('hidden'); }
}

// ⭐ ОБРАБОТЧИК: Запрос на сброс пароля
async function handleForgotPassword(e) {
    e.preventDefault();
    // ⭐ Нормализуем email — сервер ищет без учёта регистра
    const email = document.getElementById('forgotEmail').value.trim().toLowerCase();
    const errorDiv = document.getElementById('forgotError');
    const successDiv = document.getElementById('forgotSuccess');

    errorDiv.classList.add('hidden');
    successDiv.classList.add('hidden');

    const result = await forgotPassword(email);

    if (result.success) {
        successDiv.textContent = result.data.message || 'Если такой email существует, письмо отправлено.';
        successDiv.classList.remove('hidden');
        document.getElementById('forgotPasswordForm').reset();
    } else {
        errorDiv.textContent = result.error || 'Ошибка отправки запроса';
        errorDiv.classList.remove('hidden');
    }
}

// ⭐ ОБРАБОТЧИК: Установка нового пароля
async function handleResetPassword(e) {
    e.preventDefault();
    const newPassword = document.getElementById('resetNewPassword').value;
    const confirmPassword = document.getElementById('resetConfirmPassword').value;
    const errorDiv = document.getElementById('resetError');
    const successDiv = document.getElementById('resetSuccess');

    errorDiv.classList.add('hidden');
    successDiv.classList.add('hidden');

    if (newPassword !== confirmPassword) {
        errorDiv.textContent = 'Пароли не совпадают';
        errorDiv.classList.remove('hidden');
        return;
    }
    if (newPassword.length < 6) {
        errorDiv.textContent = 'Пароль должен содержать минимум 6 символов';
        errorDiv.classList.remove('hidden');
        return;
    }

    const result = await resetPassword(state.resetToken, newPassword);

    if (result.success) {
        successDiv.textContent = result.data.message || 'Пароль успешно изменён!';
        successDiv.classList.remove('hidden');
        document.getElementById('resetPasswordForm').reset();
        setTimeout(() => navigate('login'), 2000); // Через 2 секунды перекидываем на вход
    } else {
        errorDiv.textContent = result.error || 'Ошибка сброса пароля';
        errorDiv.classList.remove('hidden');
    }
}

function logout() {
    fetch('/api/logout', { method: 'POST' }).catch(() => {});
    cleanupRecording();
    
    if (state.userId) {
        localStorage.removeItem('progress_' + state.userId);
        localStorage.removeItem('achievements_' + state.userId);
    }

    state.isAuthenticated = false; state.currentUser = null; state.userId = null; state.isRecording = false; state.isTranscribing = false;
    state.homeState = { miniQuiz: { questions: [], answers: [], currentIdx: 0, score: 0, isComplete: false }, searchQuery: '' };
    state.userProgress = { topicScores: {}, activity: [], answers: [], streak: 0, lastActiveDate: null, totalInterviews: 0, totalQuestions: 0, averageScore: 0, totalTime: 0, xp: 0, rank: 'Script Kiddie', dailyQuizDone: false, lastQuizDate: null, masteredQuestions: [] };
    state.leaderboard = [];
    state.resultsFilter = 'all';
    state.subQuizState.isOpen = false;
    state.achievements = { unlocked: [], stats: { totalInterviews: 0, totalQuestions: 0, topicsCompleted: [], bestScores: [], perfectScores: 0, quizRecord: 0 } };
    document.getElementById('toast-container')?.replaceChildren();
    navigate('login');
}

// ============ РЕНДЕР ============
function renderApp() {
    const app = document.getElementById('app');
    let pageContent = '';
    switch (state.currentPage) {
        case 'login': pageContent = renderLoginPage(); break;
        case 'register': pageContent = renderRegisterPage(); break;
        case 'forgot-password': pageContent = renderForgotPasswordPage(); break; // ⭐ НОВАЯ СТРАНИЦА
        case 'reset-password': pageContent = renderResetPasswordPage(); break; // ⭐ НОВАЯ СТРАНИЦА
        case 'home': pageContent = renderHomePage(); break;
        case 'topics': pageContent = renderTopicsPage(); break;
        case 'select-questions': pageContent = renderQuestionSelectionPage(); break;
        case 'interview': pageContent = renderInterviewPage(); break;
        case 'results': pageContent = renderResultsPage(); break;
        case 'profile': pageContent = renderProfilePage(); break;
        default: pageContent = renderLoginPage();
    }
    const previousToasts = document.getElementById('toast-container');
    app.innerHTML = renderHeader() + pageContent + renderSubQuizModal() + '<div id="toast-container" class="toast-container"></div>';

    if (previousToasts) document.getElementById('toast-container').replaceWith(previousToasts);
    
    const form = document.getElementById(state.currentPage === 'login' ? 'loginForm' : state.currentPage === 'register' ? 'registerForm' : '');
    if (form) form.addEventListener('submit', state.currentPage === 'login' ? handleLogin : handleRegister);
    
    if (state.currentPage === 'profile') {
        const passForm = document.getElementById('changePasswordForm');
        if (passForm) passForm.addEventListener('submit', handleChangePassword);
    }

    if (state.currentPage === 'forgot-password') {
        const forgotForm = document.getElementById('forgotPasswordForm');
        if (forgotForm) forgotForm.addEventListener('submit', handleForgotPassword);
    }
    
    if (state.currentPage === 'reset-password') {
        const resetForm = document.getElementById('resetPasswordForm');
        if (resetForm) resetForm.addEventListener('submit', handleResetPassword);
    }

    if (state.currentPage === 'home' && state.homeState.searchQuery) updateSearchResults(state.homeState.searchQuery);
    if (state.currentPage === 'results') {
        setTimeout(() => {
            document.querySelectorAll('.progress-ring-circle').forEach(circle => {
                const scoreSpan = circle.parentElement?.parentElement?.querySelector('.font-bold');
                if (scoreSpan) { const score = parseInt(scoreSpan.textContent); if (!isNaN(score)) circle.style.strokeDashoffset = 283 - (283 * score) / 100; }
            });
        }, 100);
    }
}

// ============ АВТОРИЗАЦИЯ ПРИ ЗАГРУЗКЕ ============
async function checkAuth() {
    try {
        const res = await fetch('/api/profile');
        if (res.ok) {
            const data = await res.json();
            state.isAuthenticated = true;
            state.currentUser = data.username;
            state.userId = data.id;
            
            await loadUserProgress();
            await loadAchievements();
            await loadLeaderboard();
            
            updateStreak();
            syncUserStats();
            ensureHomeState();
            checkAndUnlockAchievements();
            return true;
        }
    } catch (e) { 
        console.log('Нет активной сессии'); 
    }
    return false;
}

// ============ ИНИЦИАЛИЗАЦИЯ ============
window.onload = async function() {
    await checkAuth();

    window.onpopstate = function(event) {
        if (event.state) {
            cleanupRecording(); state.isRecording = false; state.isTranscribing = false;
            state.subQuizState.isOpen = false;
            state.currentFeedback = null; resetRecordingState(); state.currentQuestion = 0; state.timeLeft = 240; state.results = [];
            state.currentPage = event.state.page; state.currentTopic = event.state.topicId || null;
            if (!state.isAuthenticated && !['login', 'register', 'forgot-password', 'reset-password'].includes(state.currentPage)) { state.currentPage = 'login'; state.currentTopic = null; }
            if (['interview', 'select-questions'].includes(state.currentPage) && !questions[state.currentTopic]) state.currentPage = 'topics';
            if (state.currentTopic && questions[state.currentTopic]) {
                if (state.currentPage === 'select-questions') { state.currentTopicQuestions = getAllTopicQuestions(state.currentTopic); state.selectedQuestionIndices = []; state.selectedDifficulty = 'all'; }
                else { state.currentTopicQuestions = getAllTopicQuestions(state.currentTopic); }
            }
            renderApp();
        }
    };

    const hash = window.location.hash.substring(1);
    const hashParts = hash.split('/');
    const page = hashParts[0]; const param = hashParts[1];
    
    // ⭐ Обработка ссылки сброса пароля (из письма)
    if (page === 'reset-password' && param) {
        state.resetToken = param;
        navigate('reset-password');
    }
    else if (page === 'forgot-password') navigate('forgot-password');
    else if (page === 'register') navigate('register');
    else if (page === 'home') navigate(state.isAuthenticated ? 'home' : 'login');
    else if (page === 'topics') navigate(state.isAuthenticated ? 'topics' : 'login');
    else if (page === 'select-questions' && param && state.isAuthenticated) openQuestionSelection(param);
    else if (page === 'results') navigate(state.isAuthenticated ? 'results' : 'login');
    else if (page === 'profile') navigate(state.isAuthenticated ? 'profile' : 'login');
    else if (page === 'interview' && param && state.isAuthenticated) startInterview(param);
    else navigate(state.isAuthenticated ? 'home' : 'login');
};

// ============ ЭКСПОРТ ============
window.navigate = navigate;