const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const session = require('express-session');
const bcrypt = require('bcryptjs');

const app = express();
const PORT = process.env.PORT || 5000;
// API Keys
const WATCHMODE_API_KEY = '3RPqNFDfIackZH93IFxENsb1Y6PYj2ENjN2Y1FRk';
const TMDB_API_KEY = 'd7df3557a73bbdf3798af6e36742c279';
const WATCHMODE_BASE = 'https://api.watchmode.com/v1';
const TMDB_BASE = 'https://api.themoviedb.org/3';
const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p/w500';

// Data storage
const DATA_DIR = path.join(__dirname, 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const FAVORITES_FILE = path.join(DATA_DIR, 'favorites.json');
const WATCHLIST_FILE = path.join(DATA_DIR, 'watchlist.json');
const WATCHED_FILE = path.join(DATA_DIR, 'watched.json');

// Create data directory if it doesn't exist
if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
}

// Helper to read JSON file safely
function readJSONFile(filePath, defaultValue = []) {
    try {
        if (fs.existsSync(filePath)) {
            const content = fs.readFileSync(filePath, 'utf-8');
            return content ? JSON.parse(content) : defaultValue;
        }
    } catch (e) {
        console.error(`Error reading ${filePath}:`, e.message);
    }
    return defaultValue;
}

// Helper to write JSON file
function writeJSONFile(filePath, data) {
    try {
        fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
        return true;
    } catch (e) {
        console.error(`Error writing ${filePath}:`, e.message);
        return false;
    }
}

// Initialize files with default data
function initFiles() {
    // Users file
    let users = readJSONFile(USERS_FILE, []);
    if (users.length === 0) {
        const hashedPassword = bcrypt.hashSync('admin123', 10);
        users = [{
            id: '1',
            username: 'admin',
            password: hashedPassword,
            email: 'admin@smiley.com',
            createdAt: new Date().toISOString(),
            role: 'admin'
        }];
        writeJSONFile(USERS_FILE, users);
        console.log('Default admin created: username="admin", password="admin123"');
    }
    
    // Other files
    if (!fs.existsSync(FAVORITES_FILE)) writeJSONFile(FAVORITES_FILE, {});
    if (!fs.existsSync(WATCHLIST_FILE)) writeJSONFile(WATCHLIST_FILE, {});
    if (!fs.existsSync(WATCHED_FILE)) writeJSONFile(WATCHED_FILE, {});
}

initFiles();

// Session middleware
app.use(session({
    secret: 'smiley-movie-secret-key-' + crypto.randomBytes(16).toString('hex'),
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 30 * 24 * 60 * 60 * 1000 }
}));

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));

// ==================== AUTH ROUTES ====================
app.post('/api/auth/register', async (req, res) => {
    try {
        const { username, password, email } = req.body;
        if (!username || !password) {
            return res.status(400).json({ error: 'Username and password required' });
        }
        
        const users = readJSONFile(USERS_FILE, []);
        if (users.find(u => u.username === username)) {
            return res.status(400).json({ error: 'Username already exists' });
        }
        
        const hashedPassword = bcrypt.hashSync(password, 10);
        const newUser = {
            id: crypto.randomBytes(16).toString('hex'),
            username,
            password: hashedPassword,
            email: email || '',
            createdAt: new Date().toISOString(),
            role: 'user'
        };
        
        users.push(newUser);
        writeJSONFile(USERS_FILE, users);
        
        // Initialize user lists
        const favorites = readJSONFile(FAVORITES_FILE, {});
        const watchlist = readJSONFile(WATCHLIST_FILE, {});
        const watched = readJSONFile(WATCHED_FILE, {});
        
        favorites[newUser.id] = [];
        watchlist[newUser.id] = [];
        watched[newUser.id] = [];
        
        writeJSONFile(FAVORITES_FILE, favorites);
        writeJSONFile(WATCHLIST_FILE, watchlist);
        writeJSONFile(WATCHED_FILE, watched);
        
        req.session.userId = newUser.id;
        req.session.username = newUser.username;
        req.session.role = newUser.role;
        
        res.json({ success: true, user: { id: newUser.id, username: newUser.username, role: newUser.role } });
    } catch (error) {
        res.status(500).json({ error: 'Registration failed' });
    }
});

app.post('/api/auth/login', async (req, res) => {
    try {
        const { username, password } = req.body;
        const users = readJSONFile(USERS_FILE, []);
        const user = users.find(u => u.username === username);
        
        if (!user || !bcrypt.compareSync(password, user.password)) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }
        
        req.session.userId = user.id;
        req.session.username = user.username;
        req.session.role = user.role;
        
        res.json({ success: true, user: { id: user.id, username: user.username, role: user.role } });
    } catch (error) {
        res.status(500).json({ error: 'Login failed' });
    }
});

app.post('/api/auth/logout', (req, res) => {
    req.session.destroy();
    res.json({ success: true });
});

app.get('/api/auth/me', (req, res) => {
    if (!req.session.userId) {
        return res.json({ user: null });
    }
    res.json({ user: { id: req.session.userId, username: req.session.username, role: req.session.role } });
});

// Auth middleware
function requireAuth(req, res, next) {
    if (!req.session.userId) {
        return res.status(401).json({ error: 'Please login' });
    }
    next();
}

// ==================== MOVIE ROUTES ====================
app.get('/api/search', async (req, res) => {
    try {
        const { query } = req.query;
        const url = new URL(`${TMDB_BASE}/search/movie`);
        url.searchParams.append('api_key', TMDB_API_KEY);
        url.searchParams.append('query', query);
        
        const response = await fetch(url);
        const data = await response.json();
        
        const movies = (data.results || []).map(m => ({
            id: m.id.toString(),
            title: m.title,
            year: m.release_date ? m.release_date.substring(0, 4) : 'N/A',
            poster: m.poster_path ? TMDB_IMAGE_BASE + m.poster_path : null,
            user_rating: m.vote_average,
            overview: m.overview
        }));
        
        res.json(movies);
    } catch (error) {
        res.status(500).json({ error: 'Search failed' });
    }
});

app.get('/api/movie/:id', async (req, res) => {
    try {
        const url = new URL(`${TMDB_BASE}/movie/${req.params.id}`);
        url.searchParams.append('api_key', TMDB_API_KEY);
        
        const response = await fetch(url);
        const data = await response.json();
        
        res.json({
            id: data.id.toString(),
            title: data.title,
            year: data.release_date ? data.release_date.substring(0, 4) : 'N/A',
            poster: data.poster_path ? TMDB_IMAGE_BASE + data.poster_path : null,
            user_rating: data.vote_average,
            overview: data.overview,
            genres: data.genres?.map(g => g.name) || []
        });
    } catch (error) {
        res.status(500).json({ error: 'Failed to get movie' });
    }
});

app.get('/api/trending', async (req, res) => {
    try {
        const url = new URL(`${TMDB_BASE}/trending/movie/week`);
        url.searchParams.append('api_key', TMDB_API_KEY);
        
        const response = await fetch(url);
        const data = await response.json();
        
        const movies = (data.results || []).slice(0, 24).map(m => ({
            id: m.id.toString(),
            title: m.title,
            year: m.release_date ? m.release_date.substring(0, 4) : 'N/A',
            poster: m.poster_path ? TMDB_IMAGE_BASE + m.poster_path : null,
            backdrop: m.backdrop_path ? 'https://image.tmdb.org/t/p/original' + m.backdrop_path : null,
            user_rating: m.vote_average,
            overview: m.overview
        }));
        
        res.json(movies);
    } catch (error) {
        res.status(500).json({ error: 'Failed to get trending' });
    }
});

app.get('/api/popular', async (req, res) => {
    try {
        const url = new URL(`${TMDB_BASE}/movie/popular`);
        url.searchParams.append('api_key', TMDB_API_KEY);
        
        const response = await fetch(url);
        const data = await response.json();
        
        const movies = (data.results || []).slice(0, 24).map(m => ({
            id: m.id.toString(),
            title: m.title,
            year: m.release_date ? m.release_date.substring(0, 4) : 'N/A',
            poster: m.poster_path ? TMDB_IMAGE_BASE + m.poster_path : null,
            user_rating: m.vote_average,
            overview: m.overview
        }));
        
        res.json(movies);
    } catch (error) {
        res.status(500).json({ error: 'Failed to get popular' });
    }
});

app.get('/api/top-rated', async (req, res) => {
    try {
        const url = new URL(`${TMDB_BASE}/movie/top_rated`);
        url.searchParams.append('api_key', TMDB_API_KEY);
        
        const response = await fetch(url);
        const data = await response.json();
        
        const movies = (data.results || []).slice(0, 24).map(m => ({
            id: m.id.toString(),
            title: m.title,
            year: m.release_date ? m.release_date.substring(0, 4) : 'N/A',
            poster: m.poster_path ? TMDB_IMAGE_BASE + m.poster_path : null,
            user_rating: m.vote_average,
            overview: m.overview
        }));
        
        res.json(movies);
    } catch (error) {
        res.status(500).json({ error: 'Failed to get top rated' });
    }
});

app.get('/api/upcoming', async (req, res) => {
    try {
        const url = new URL(`${TMDB_BASE}/movie/upcoming`);
        url.searchParams.append('api_key', TMDB_API_KEY);
        
        const response = await fetch(url);
        const data = await response.json();
        
        const movies = (data.results || []).slice(0, 24).map(m => ({
            id: m.id.toString(),
            title: m.title,
            year: m.release_date ? m.release_date.substring(0, 4) : 'N/A',
            poster: m.poster_path ? TMDB_IMAGE_BASE + m.poster_path : null,
            user_rating: m.vote_average,
            overview: m.overview
        }));
        
        res.json(movies);
    } catch (error) {
        res.status(500).json({ error: 'Failed to get upcoming' });
    }
});

app.get('/api/genres', async (req, res) => {
    try {
        const url = new URL(`${TMDB_BASE}/genre/movie/list`);
        url.searchParams.append('api_key', TMDB_API_KEY);
        
        const response = await fetch(url);
        const data = await response.json();
        res.json(data.genres || []);
    } catch (error) {
        res.status(500).json({ error: 'Failed to get genres' });
    }
});

app.get('/api/discover', async (req, res) => {
    try {
        const { genre, sort_by = 'popularity.desc', page = 1 } = req.query;
        const url = new URL(`${TMDB_BASE}/discover/movie`);
        url.searchParams.append('api_key', TMDB_API_KEY);
        url.searchParams.append('sort_by', sort_by);
        url.searchParams.append('page', page);
        if (genre) url.searchParams.append('with_genres', genre);
        
        const response = await fetch(url);
        const data = await response.json();
        
        const movies = (data.results || []).map(m => ({
            id: m.id.toString(),
            title: m.title,
            year: m.release_date ? m.release_date.substring(0, 4) : 'N/A',
            poster: m.poster_path ? TMDB_IMAGE_BASE + m.poster_path : null,
            user_rating: m.vote_average,
            overview: m.overview
        }));
        
        res.json({ results: movies, page: data.page, total_pages: data.total_pages });
    } catch (error) {
        res.status(500).json({ error: 'Failed to discover' });
    }
});

app.get('/api/sources/:id', async (req, res) => {
    try {
        const url = new URL(`${WATCHMODE_BASE}/title/${req.params.id}/sources/`);
        url.searchParams.append('apiKey', WATCHMODE_API_KEY);
        
        const response = await fetch(url);
        const data = await response.json();
        res.json(data);
    } catch (error) {
        res.json([]);
    }
});

app.get('/api/videos/:id', async (req, res) => {
    try {
        const url = new URL(`${TMDB_BASE}/movie/${req.params.id}/videos`);
        url.searchParams.append('api_key', TMDB_API_KEY);
        
        const response = await fetch(url);
        const data = await response.json();
        res.json(data.results || []);
    } catch (error) {
        res.json([]);
    }
});

app.get('/api/cast/:id', async (req, res) => {
    try {
        const url = new URL(`${TMDB_BASE}/movie/${req.params.id}/credits`);
        url.searchParams.append('api_key', TMDB_API_KEY);
        
        const response = await fetch(url);
        const data = await response.json();
        
        const cast = (data.cast || []).slice(0, 20).map(c => ({
            name: c.name,
            character: c.character,
            profile: c.profile_path ? TMDB_IMAGE_BASE + c.profile_path : null
        }));
        
        res.json(cast);
    } catch (error) {
        res.json([]);
    }
});

// ==================== USER DATA ROUTES ====================
app.get('/api/user/:type', requireAuth, (req, res) => {
    try {
        const { type } = req.params;
        let file;
        if (type === 'favorites') file = FAVORITES_FILE;
        else if (type === 'watchlist') file = WATCHLIST_FILE;
        else if (type === 'watched') file = WATCHED_FILE;
        else return res.status(400).json({ error: 'Invalid type' });
        
        const data = readJSONFile(file, {});
        res.json(data[req.session.userId] || []);
    } catch (error) {
        res.json([]);
    }
});

app.post('/api/user/:type', requireAuth, (req, res) => {
    try {
        const { type } = req.params;
        const { movieId, data: itemData } = req.body;
        
        let file;
        if (type === 'favorites') file = FAVORITES_FILE;
        else if (type === 'watchlist') file = WATCHLIST_FILE;
        else if (type === 'watched') file = WATCHED_FILE;
        else return res.status(400).json({ error: 'Invalid type' });
        
        const allData = readJSONFile(file, {});
        if (!allData[req.session.userId]) allData[req.session.userId] = [];
        
        const exists = allData[req.session.userId].find(i => i.id === movieId);
        if (!exists) {
            allData[req.session.userId].push({ ...itemData, id: movieId, addedAt: new Date().toISOString() });
            writeJSONFile(file, allData);
        }
        
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ error: 'Failed to save' });
    }
});

app.delete('/api/user/:type/:movieId', requireAuth, (req, res) => {
    try {
        const { type, movieId } = req.params;
        
        let file;
        if (type === 'favorites') file = FAVORITES_FILE;
        else if (type === 'watchlist') file = WATCHLIST_FILE;
        else if (type === 'watched') file = WATCHED_FILE;
        else return res.status(400).json({ error: 'Invalid type' });
        
        const allData = readJSONFile(file, {});
        if (allData[req.session.userId]) {
            allData[req.session.userId] = allData[req.session.userId].filter(i => i.id !== movieId);
            writeJSONFile(file, allData);
        }
        
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ error: 'Failed to delete' });
    }
});

// ==================== ADMIN ROUTES ====================
function requireAdmin(req, res, next) {
    if (!req.session.userId || req.session.role !== 'admin') {
        return res.status(403).json({ error: 'Admin access required' });
    }
    next();
}

app.get('/api/admin/stats', requireAdmin, (req, res) => {
    try {
        const users = readJSONFile(USERS_FILE, []);
        const favorites = readJSONFile(FAVORITES_FILE, {});
        const watchlist = readJSONFile(WATCHLIST_FILE, {});
        const watched = readJSONFile(WATCHED_FILE, {});
        
        res.json({
            totalUsers: users.length,
            totalFavorites: Object.values(favorites).reduce((s, a) => s + a.length, 0),
            totalWatchlist: Object.values(watchlist).reduce((s, a) => s + a.length, 0),
            totalWatched: Object.values(watched).reduce((s, a) => s + a.length, 0),
            cacheSize: 0
        });
    } catch (error) {
        res.status(500).json({ error: 'Failed to get stats' });
    }
});

app.get('/api/admin/users', requireAdmin, (req, res) => {
    try {
        const users = readJSONFile(USERS_FILE, []);
        const safeUsers = users.map(u => ({
            id: u.id, username: u.username, email: u.email,
            role: u.role, createdAt: u.createdAt
        }));
        res.json(safeUsers);
    } catch (error) {
        res.status(500).json({ error: 'Failed to get users' });
    }
});

// Create public directory if it doesn't exist
if (!fs.existsSync(path.join(__dirname, 'public'))) {
    fs.mkdirSync(path.join(__dirname, 'public'));
}

app.listen(PORT, '0.0.0.0', () => {
    console.log(`
╔══════════════════════════════════════════════════════════╗
║                                                          ║
║   🎬 SMILEY MOVIE PLATFORM - READY!                      ║
║                                                          ║
║   📍 Local:  http://localhost:${PORT}                       ║
║   👤 Admin:  username="admin", password="admin123"        ║
║                                                          ║
║   💕 Made with love for your girlfriend! 💕               ║
║                                                          ║
╚══════════════════════════════════════════════════════════╝
    `);
});
