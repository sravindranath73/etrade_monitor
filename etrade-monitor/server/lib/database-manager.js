/**
 * database-manager.js
 * SQLite database operations using sql.js (pure JavaScript, no native compilation)
 * 
 * CHANGED in v5.22.2-web.1:
 *   - Replaced better-sqlite3 with sql.js
 *   - sql.js is async for init (loads WASM), then sync for queries
 *   - Added auto-save to persist changes to disk
 */

const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

let SQL = null; // Cached sql.js module (loaded once)

class DatabaseManager {
    constructor(dbPath) {
        this.dbPath = dbPath;
        this.db = null;
        this._saveTimer = null;
        this._dirty = false;
    }

    /**
     * Open or create the database (async - must await)
     */
    async open() {
        // Ensure directory exists
        const dir = path.dirname(this.dbPath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }

        // Initialize sql.js module (once)
        if (!SQL) {
            SQL = await initSqlJs();
        }

        // Load existing database or create new
        if (fs.existsSync(this.dbPath)) {
            const buffer = fs.readFileSync(this.dbPath);
            this.db = new SQL.Database(buffer);
            console.log(`[DB] Loaded existing: ${this.dbPath}`);
        } else {
            this.db = new SQL.Database();
            console.log(`[DB] Created new: ${this.dbPath}`);
        }

        this.db.run('PRAGMA foreign_keys = ON;');
        this._initTables();

        // Auto-save every 30 seconds if dirty
        this._saveTimer = setInterval(() => {
            if (this._dirty) this.save();
        }, 30000);
    }

    /**
     * Create tables if they don't exist
     */
    _initTables() {
        this.db.run(`
            CREATE TABLE IF NOT EXISTS cached_data (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at TEXT NOT NULL DEFAULT (datetime('now'))
            )
        `);
        this.db.run(`
            CREATE TABLE IF NOT EXISTS api_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp TEXT NOT NULL DEFAULT (datetime('now')),
                endpoint TEXT NOT NULL,
                method TEXT NOT NULL DEFAULT 'GET',
                status_code INTEGER,
                response_size INTEGER,
                duration_ms INTEGER,
                error TEXT
            )
        `);
        this.db.run(`
            CREATE TABLE IF NOT EXISTS refresh_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp TEXT NOT NULL DEFAULT (datetime('now')),
                account_num TEXT NOT NULL,
                balances_ok INTEGER DEFAULT 0,
                positions_ok INTEGER DEFAULT 0,
                lots_ok INTEGER DEFAULT 0,
                orders_ok INTEGER DEFAULT 0,
                chains_ok INTEGER DEFAULT 0,
                error TEXT
            )
        `);
        this._dirty = true;
        this.save();
    }

    /**
     * Write database to disk
     */
    save() {
        if (!this.db) return;
        try {
            const data = this.db.export();
            const buffer = Buffer.from(data);
            fs.writeFileSync(this.dbPath, buffer);
            this._dirty = false;
        } catch (err) {
            console.error(`[DB] Save error: ${err.message}`);
        }
    }

    /**
     * Cache a value
     */
    setCache(key, value) {
        const stmt = this.db.prepare('INSERT OR REPLACE INTO cached_data (key, value, updated_at) VALUES (?, ?, datetime(\'now\'))');
        stmt.run([key, JSON.stringify(value)]);
        stmt.free();
        this._dirty = true;
    }

    /**
     * Get a cached value
     */
    getCache(key) {
        const stmt = this.db.prepare('SELECT value FROM cached_data WHERE key = ?');
        stmt.bind([key]);
        if (stmt.step()) {
            const row = stmt.getAsObject();
            stmt.free();
            return JSON.parse(row.value);
        }
        stmt.free();
        return null;
    }

    /**
     * Log an API call
     */
    logApiCall(endpoint, method, statusCode, responseSize, durationMs, error = null) {
        const stmt = this.db.prepare('INSERT INTO api_log (endpoint, method, status_code, response_size, duration_ms, error) VALUES (?, ?, ?, ?, ?, ?)');
        stmt.run([endpoint, method, statusCode, responseSize, durationMs, error]);
        stmt.free();
        this._dirty = true;
    }

    /**
     * Get recent API logs
     */
    getApiLogs(limit = 100) {
        const results = [];
        const stmt = this.db.prepare('SELECT * FROM api_log ORDER BY id DESC LIMIT ?');
        stmt.bind([limit]);
        while (stmt.step()) {
            results.push(stmt.getAsObject());
        }
        stmt.free();
        return results;
    }

    /**
     * Log a refresh cycle
     */
    logRefresh(accountNum, results) {
        const stmt = this.db.prepare('INSERT INTO refresh_history (account_num, balances_ok, positions_ok, lots_ok, orders_ok, chains_ok, error) VALUES (?, ?, ?, ?, ?, ?, ?)');
        stmt.run([
            accountNum,
            results.balances ? 1 : 0,
            results.positions ? 1 : 0,
            results.lots ? 1 : 0,
            results.orders ? 1 : 0,
            results.chains ? 1 : 0,
            results.error || null,
        ]);
        stmt.free();
        this._dirty = true;
    }

    /**
     * Run a raw SQL query (for Query DB tab)
     */
    rawQuery(sql) {
        try {
            const trimmed = sql.trim().toUpperCase();
            if (trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA')) {
                const results = [];
                const stmt = this.db.prepare(sql);
                const columns = stmt.getColumnNames();
                while (stmt.step()) {
                    results.push(stmt.getAsObject());
                }
                stmt.free();
                return { success: true, columns, rows: results, rowCount: results.length };
            } else {
                this.db.run(sql);
                this._dirty = true;
                return { success: true, message: 'Query executed' };
            }
        } catch (error) {
            return { success: false, error: error.message };
        }
    }

    close() {
        if (this._saveTimer) {
            clearInterval(this._saveTimer);
        }
        if (this.db) {
            this.save(); // Final save
            this.db.close();
            console.log(`[DB] Closed: ${this.dbPath}`);
        }
    }
}

module.exports = DatabaseManager;
