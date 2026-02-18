/**
 * spread-manager.js
 * Manages the spread tracking SQLite database using sql.js
 * 
 * CHANGED in v5.22.2-web.1:
 *   - Replaced better-sqlite3 with sql.js (pure JS)
 *   - load() is now async
 *   - Added save() for disk persistence
 *   - sql.js uses prepare/bind/step pattern instead of get/all/run
 */

const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

let SQL = null;

const EventType = {
    SPREAD_CREATED: 'SPREAD_CREATED',
    SPREAD_ID_ASSIGNED: 'SPREAD_ID_ASSIGNED',
    SHORT_LEG_ADDED: 'SHORT_LEG_ADDED',
    LONG_LEG_ADDED: 'LONG_LEG_ADDED',
    CONTRACTS_ADDED: 'CONTRACTS_ADDED',
    LEG_CLOSED: 'LEG_CLOSED',
    SPREAD_CLOSED: 'SPREAD_CLOSED',
    MARGIN_SET: 'MARGIN_SET',
    MARGIN_UPDATED: 'MARGIN_UPDATED',
    PRICE_SNAPSHOT: 'PRICE_SNAPSHOT',
    NOTE_ADDED: 'NOTE_ADDED',
};

class SpreadManager {
    constructor(dbPath) {
        this.dbPath = dbPath;
        this.db = null;
        this._saveTimer = null;
        this._dirty = false;
    }

    /**
     * Load existing database or create new one (async)
     */
    async load() {
        const dir = path.dirname(this.dbPath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }

        if (!SQL) {
            SQL = await initSqlJs();
        }

        if (fs.existsSync(this.dbPath)) {
            const buffer = fs.readFileSync(this.dbPath);
            this.db = new SQL.Database(buffer);
            console.log(`[SpreadDB] Loaded existing: ${this.dbPath}`);
        } else {
            this.db = new SQL.Database();
            console.log(`[SpreadDB] Created new: ${this.dbPath}`);
        }

        this.db.run('PRAGMA foreign_keys = ON;');
        this._initTables();

        this._saveTimer = setInterval(() => {
            if (this._dirty) this.save();
        }, 30000);
    }

    save() {
        if (!this.db) return;
        try {
            const data = this.db.export();
            fs.writeFileSync(this.dbPath, Buffer.from(data));
            this._dirty = false;
        } catch (err) {
            console.error(`[SpreadDB] Save error: ${err.message}`);
        }
    }

    _initTables() {
        this.db.run(`
            CREATE TABLE IF NOT EXISTS spreads (
                spread_id TEXT PRIMARY KEY,
                account_id TEXT NOT NULL,
                symbol TEXT NOT NULL,
                option_type TEXT NOT NULL,
                short_strike REAL NOT NULL,
                created_at TEXT NOT NULL,
                status TEXT DEFAULT 'ACTIVE',
                closed_at TEXT,
                margin_value REAL,
                notes TEXT
            )
        `);
        this.db.run(`
            CREATE TABLE IF NOT EXISTS spread_legs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                spread_id TEXT NOT NULL,
                position_id TEXT,
                lot_id TEXT,
                leg_type TEXT NOT NULL,
                symbol TEXT NOT NULL,
                strike REAL NOT NULL,
                expiry_date TEXT NOT NULL,
                quantity INTEGER NOT NULL,
                cost_basis REAL,
                market_value REAL,
                added_at TEXT NOT NULL,
                closed_at TEXT,
                acquired_date TEXT,
                FOREIGN KEY (spread_id) REFERENCES spreads(spread_id)
            )
        `);
        this.db.run(`
            CREATE TABLE IF NOT EXISTS spread_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                spread_id TEXT NOT NULL,
                timestamp TEXT NOT NULL DEFAULT (datetime('now')),
                event_type TEXT NOT NULL,
                description TEXT,
                data TEXT,
                FOREIGN KEY (spread_id) REFERENCES spreads(spread_id)
            )
        `);
        this.db.run(`
            CREATE TABLE IF NOT EXISTS price_snapshots (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                spread_id TEXT NOT NULL,
                timestamp TEXT NOT NULL DEFAULT (datetime('now')),
                short_price REAL,
                long_price REAL,
                spread_value REAL,
                ndx_price REAL,
                data TEXT,
                FOREIGN KEY (spread_id) REFERENCES spreads(spread_id)
            )
        `);
        this.db.run('CREATE INDEX IF NOT EXISTS idx_spreads_status ON spreads(status)');
        this.db.run('CREATE INDEX IF NOT EXISTS idx_spreads_account ON spreads(account_id)');
        this.db.run('CREATE INDEX IF NOT EXISTS idx_legs_spread ON spread_legs(spread_id)');
        this.db.run('CREATE INDEX IF NOT EXISTS idx_logs_spread ON spread_logs(spread_id)');
        this.db.run('CREATE INDEX IF NOT EXISTS idx_snapshots_spread ON price_snapshots(spread_id)');
        this._dirty = true;
        this.save();
    }

    // ── Helper: run SELECT and return array of objects ──
    _queryAll(sql, params = []) {
        const results = [];
        const stmt = this.db.prepare(sql);
        if (params.length) stmt.bind(params);
        while (stmt.step()) {
            results.push(stmt.getAsObject());
        }
        stmt.free();
        return results;
    }

    // ── Helper: run SELECT and return first row or null ──
    _queryOne(sql, params = []) {
        const stmt = this.db.prepare(sql);
        if (params.length) stmt.bind(params);
        let row = null;
        if (stmt.step()) {
            row = stmt.getAsObject();
        }
        stmt.free();
        return row;
    }

    // ── Helper: run INSERT/UPDATE/DELETE ──
    _exec(sql, params = []) {
        const stmt = this.db.prepare(sql);
        stmt.run(params);
        stmt.free();
        this._dirty = true;
    }

    // ─────────────────────────────────────────────
    // SPREAD PROCESSING
    // ─────────────────────────────────────────────

    processSpreads(accountId, lots, orders) {
        const lotGroups = this._groupLotsIntoSpreads(lots);
        const existingSpreads = this.getActiveSpreads(accountId);
        const processedIds = new Set();

        for (const group of lotGroups) {
            const matchedSpread = this._findMatchingSpread(existingSpreads, group);
            if (matchedSpread) {
                this._updateSpread(matchedSpread.spread_id, group);
                processedIds.add(matchedSpread.spread_id);
            } else {
                const spreadId = this._generateSpreadId(accountId);
                this._createSpread(spreadId, accountId, group);
                processedIds.add(spreadId);
            }
        }

        for (const existing of existingSpreads) {
            if (!processedIds.has(existing.spread_id)) {
                this._closeSpread(existing.spread_id);
            }
        }

        this.save();
        return { processed: processedIds.size };
    }

    _groupLotsIntoSpreads(lots) {
        const groups = new Map();
        for (const lot of lots) {
            const parsed = this._parseOptionSymbol(lot);
            if (!parsed) continue;
            const key = `${parsed.baseSymbol}-${parsed.optionType}-${parsed.strike}`;
            if (!groups.has(key)) {
                groups.set(key, { symbol: parsed.baseSymbol, optionType: parsed.optionType, strike: parsed.strike, shortLegs: [], longLegs: [] });
            }
            const group = groups.get(key);
            if ((lot.remainingQty || lot.quantity || 0) < 0) {
                group.shortLegs.push({ ...lot, parsed });
            } else {
                group.longLegs.push({ ...lot, parsed });
            }
        }
        return Array.from(groups.values());
    }

    _parseOptionSymbol(lot) {
        try {
            if (lot.Product) {
                return {
                    baseSymbol: this._reverseConvertSymbol(lot.Product.symbol),
                    optionType: lot.Product.callPut,
                    strike: lot.Product.strikePrice,
                    expiry: `${lot.Product.expiryYear}-${String(lot.Product.expiryMonth).padStart(2, '0')}-${String(lot.Product.expiryDay).padStart(2, '0')}`,
                };
            }
            const desc = lot.symbolDescription || lot.symbol || '';
            const callPutMatch = desc.match(/(Call|Put)/i);
            const strikeMatch = desc.match(/\$([0-9,]+)/);
            const symbolMatch = desc.match(/^(NDXP|SPXP|RUTP|NDX|SPX|RUT)/i);
            if (!callPutMatch || !strikeMatch || !symbolMatch) return null;
            return {
                baseSymbol: this._reverseConvertSymbol(symbolMatch[1].toUpperCase()),
                optionType: callPutMatch[1].toUpperCase(),
                strike: parseFloat(strikeMatch[1].replace(/,/g, '')),
                expiry: lot.expiryDate || '',
            };
        } catch (err) {
            return null;
        }
    }

    _reverseConvertSymbol(symbol) {
        return { NDXP: 'NDX', SPXP: 'SPX', RUTP: 'RUT' }[symbol] || symbol;
    }

    _findMatchingSpread(existingSpreads, group) {
        return existingSpreads.find(s =>
            s.symbol === group.symbol &&
            s.option_type === group.optionType &&
            s.short_strike === group.strike
        );
    }

    _generateSpreadId(accountId) {
        const last = this._queryOne('SELECT spread_id FROM spreads WHERE account_id = ? ORDER BY CAST(SUBSTR(spread_id, 2) AS INTEGER) DESC LIMIT 1', [accountId]);
        if (!last) return 'S1';
        const match = last.spread_id.match(/S(\d+)/);
        return match ? `S${parseInt(match[1]) + 1}` : 'S1';
    }

    _createSpread(spreadId, accountId, group) {
        const now = new Date().toISOString();
        this._exec(
            'INSERT INTO spreads (spread_id, account_id, symbol, option_type, short_strike, created_at, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [spreadId, accountId, group.symbol, group.optionType, group.strike, now, 'ACTIVE']
        );

        for (const leg of group.shortLegs) {
            this._exec(
                'INSERT INTO spread_legs (spread_id, position_id, lot_id, leg_type, symbol, strike, expiry_date, quantity, cost_basis, market_value, added_at, acquired_date) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
                [spreadId, leg.positionId || null, leg.lotId || null, 'SHORT', group.symbol, group.strike, leg.parsed?.expiry || '', leg.remainingQty || leg.quantity || 0, leg.price || leg.pricePaid || null, leg.marketValue || null, now, leg.acquiredDate || null]
            );
        }
        for (const leg of group.longLegs) {
            this._exec(
                'INSERT INTO spread_legs (spread_id, position_id, lot_id, leg_type, symbol, strike, expiry_date, quantity, cost_basis, market_value, added_at, acquired_date) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
                [spreadId, leg.positionId || null, leg.lotId || null, 'LONG', group.symbol, group.strike, leg.parsed?.expiry || '', leg.remainingQty || leg.quantity || 0, leg.price || leg.pricePaid || null, leg.marketValue || null, now, leg.acquiredDate || null]
            );
        }

        this._logEvent(spreadId, EventType.SPREAD_CREATED, `Created ${spreadId}: ${group.optionType} ${group.symbol} $${group.strike}`);
        return spreadId;
    }

    _updateSpread(spreadId, group) {
        for (const leg of group.shortLegs) {
            this._exec('UPDATE spread_legs SET market_value = ? WHERE spread_id = ? AND leg_type = ? AND closed_at IS NULL', [leg.marketValue || null, spreadId, 'SHORT']);
        }
        for (const leg of group.longLegs) {
            this._exec('UPDATE spread_legs SET market_value = ? WHERE spread_id = ? AND leg_type = ? AND closed_at IS NULL', [leg.marketValue || null, spreadId, 'LONG']);
        }
    }

    _closeSpread(spreadId) {
        const now = new Date().toISOString();
        this._exec('UPDATE spreads SET status = ?, closed_at = ? WHERE spread_id = ?', ['CLOSED', now, spreadId]);
        this._exec('UPDATE spread_legs SET closed_at = ? WHERE spread_id = ? AND closed_at IS NULL', [now, spreadId]);
        this._logEvent(spreadId, EventType.SPREAD_CLOSED, `Spread ${spreadId} closed`);
    }

    // ─────────────────────────────────────────────
    // QUERIES
    // ─────────────────────────────────────────────

    getActiveSpreads(accountId) {
        return this._queryAll(`
            SELECT s.*,
                GROUP_CONCAT(CASE WHEN sl.leg_type = 'SHORT' THEN sl.expiry_date END) as short_expiries,
                GROUP_CONCAT(CASE WHEN sl.leg_type = 'LONG' THEN sl.expiry_date END) as long_expiries,
                SUM(CASE WHEN sl.leg_type = 'SHORT' THEN sl.cost_basis ELSE 0 END) as short_cost,
                SUM(CASE WHEN sl.leg_type = 'LONG' THEN sl.cost_basis ELSE 0 END) as long_cost,
                SUM(CASE WHEN sl.leg_type = 'SHORT' THEN sl.market_value ELSE 0 END) as short_market,
                SUM(CASE WHEN sl.leg_type = 'LONG' THEN sl.market_value ELSE 0 END) as long_market,
                SUM(CASE WHEN sl.leg_type = 'SHORT' THEN ABS(sl.quantity) ELSE 0 END) as short_qty,
                SUM(CASE WHEN sl.leg_type = 'LONG' THEN sl.quantity ELSE 0 END) as long_qty
            FROM spreads s
            LEFT JOIN spread_legs sl ON s.spread_id = sl.spread_id AND sl.closed_at IS NULL
            WHERE s.account_id = ? AND s.status = 'ACTIVE'
            GROUP BY s.spread_id
            ORDER BY s.spread_id
        `, [accountId]);
    }

    getClosedSpreads(filters = {}) {
        let sql = `
            SELECT s.*,
                SUM(CASE WHEN sl.leg_type = 'SHORT' THEN sl.cost_basis ELSE 0 END) as short_cost,
                SUM(CASE WHEN sl.leg_type = 'LONG' THEN sl.cost_basis ELSE 0 END) as long_cost
            FROM spreads s
            LEFT JOIN spread_legs sl ON s.spread_id = sl.spread_id
            WHERE s.status = 'CLOSED'
        `;
        const params = [];
        if (filters.accountId) { sql += ' AND s.account_id = ?'; params.push(filters.accountId); }
        if (filters.symbol) { sql += ' AND s.symbol = ?'; params.push(filters.symbol); }
        if (filters.optionType) { sql += ' AND s.option_type = ?'; params.push(filters.optionType); }
        if (filters.closedAfter) { sql += ' AND s.closed_at >= ?'; params.push(filters.closedAfter); }
        if (filters.closedBefore) { sql += ' AND s.closed_at <= ?'; params.push(filters.closedBefore); }
        sql += ' GROUP BY s.spread_id ORDER BY s.closed_at DESC';
        return this._queryAll(sql, params);
    }

    getClosedSpreadDetails(spreadId) {
        const spread = this._queryOne('SELECT * FROM spreads WHERE spread_id = ?', [spreadId]);
        const legs = this._queryAll('SELECT * FROM spread_legs WHERE spread_id = ?', [spreadId]);
        const logs = this._queryAll('SELECT * FROM spread_logs WHERE spread_id = ? ORDER BY id DESC LIMIT 50', [spreadId]);
        return { spread, legs, logs };
    }

    // ─────────────────────────────────────────────
    // MARGIN & NOTES
    // ─────────────────────────────────────────────

    setMargin(spreadId, marginValue) {
        const existing = this._queryOne('SELECT margin_value FROM spreads WHERE spread_id = ?', [spreadId]);
        const eventType = existing?.margin_value ? EventType.MARGIN_UPDATED : EventType.MARGIN_SET;
        this._exec('UPDATE spreads SET margin_value = ? WHERE spread_id = ?', [marginValue, spreadId]);
        this._logEvent(spreadId, eventType, `Margin set to ${marginValue}`);
        this.save();
        return { success: true };
    }

    addNote(spreadId, note) {
        const existing = this._queryOne('SELECT notes FROM spreads WHERE spread_id = ?', [spreadId]);
        const newNotes = existing?.notes ? `${existing.notes}\n${note}` : note;
        this._exec('UPDATE spreads SET notes = ? WHERE spread_id = ?', [newNotes, spreadId]);
        this._logEvent(spreadId, EventType.NOTE_ADDED, note);
        this.save();
        return { success: true };
    }

    // ─────────────────────────────────────────────
    // PRICE SNAPSHOTS
    // ─────────────────────────────────────────────

    addPriceSnapshot(spreadId, shortPrice, longPrice, spreadValue, ndxPrice, data = null) {
        this._exec(
            'INSERT INTO price_snapshots (spread_id, short_price, long_price, spread_value, ndx_price, data) VALUES (?, ?, ?, ?, ?, ?)',
            [spreadId, shortPrice, longPrice, spreadValue, ndxPrice, data ? JSON.stringify(data) : null]
        );
    }

    getPriceSnapshots(spreadId, limit = 100) {
        return this._queryAll('SELECT * FROM price_snapshots WHERE spread_id = ? ORDER BY id DESC LIMIT ?', [spreadId, limit]);
    }

    // ─────────────────────────────────────────────
    // LOGS
    // ─────────────────────────────────────────────

    _logEvent(spreadId, eventType, description, data = null) {
        this._exec(
            'INSERT INTO spread_logs (spread_id, event_type, description, data) VALUES (?, ?, ?, ?)',
            [spreadId, eventType, description, data ? JSON.stringify(data) : null]
        );
    }

    getLogs(spreadId, limit = 50) {
        return this._queryAll('SELECT * FROM spread_logs WHERE spread_id = ? ORDER BY id DESC LIMIT ?', [spreadId, limit]);
    }

    // ─────────────────────────────────────────────
    // RAW QUERY
    // ─────────────────────────────────────────────

    rawQuery(sql) {
        try {
            const trimmed = sql.trim().toUpperCase();
            if (trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA')) {
                const stmt = this.db.prepare(sql);
                const columns = stmt.getColumnNames();
                const rows = [];
                while (stmt.step()) { rows.push(stmt.getAsObject()); }
                stmt.free();
                return { success: true, columns, rows, rowCount: rows.length };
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
        if (this._saveTimer) clearInterval(this._saveTimer);
        if (this.db) {
            this.save();
            this.db.close();
            console.log(`[SpreadDB] Closed: ${this.dbPath}`);
        }
    }
}

module.exports = { SpreadManager, EventType };
