/**
 * server.js
 * E*TRADE Account Monitor - Web Server
 * 
 * Express server that:
 *   - Serves the React frontend
 *   - Proxies all E*TRADE API calls (keeping OAuth secrets server-side)
 *   - Manages two independent account sessions
 *   - Runs auto-refresh cycles on configurable intervals
 *   - Pushes real-time updates via WebSocket
 *   - Persists spread tracking data in SQLite
 */

const express = require('express');
const session = require('express-session');
const cookieParser = require('cookie-parser');
const { WebSocketServer } = require('ws');
const http = require('http');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const ConfigParser = require('./lib/config-parser');
const ETradeClient = require('./lib/etrade-client');
const DatabaseManager = require('./lib/database-manager');
const { SpreadManager } = require('./lib/spread-manager');

// ─────────────────────────────────────────────
// CONFIGURATION
// ─────────────────────────────────────────────

const PORT = process.env.PORT || 3000;
const SESSION_SECRET = process.env.SESSION_SECRET || uuidv4();

// Load configs for both accounts
const config1 = new ConfigParser(path.join(__dirname, '..', 'config.ini'));
const config2 = new ConfigParser(path.join(__dirname, '..', 'config2.ini'));

try { config1.load(); } catch (e) { console.warn('[Config] config.ini not found or invalid, Account 1 disabled'); }
try { config2.load(); } catch (e) { console.warn('[Config] config2.ini not found or invalid, Account 2 disabled'); }

const settings1 = config1.config ? config1.getSettingsConfig() : null;
const settings2 = config2.config ? config2.getSettingsConfig() : null;
const etrade1Config = config1.config ? config1.getEtradeConfig() : null;
const etrade2Config = config2.config ? config2.getEtradeConfig() : null;

// ─────────────────────────────────────────────
// INITIALIZE CLIENTS & DATABASES
// ─────────────────────────────────────────────

const etradeClients = {};
const databases = {};
const spreadManagers = {};

// Database & spread manager initialization (async — called at startup)
async function initDatabases() {
    // Account 1 (LLC S Corp)
    if (etrade1Config && etrade1Config.consumerKey !== 'YOUR_CONSUMER_KEY_HERE') {
        etradeClients['1'] = new ETradeClient(etrade1Config.consumerKey, etrade1Config.consumerSecret, etrade1Config.sandboxMode);
        databases['1'] = new DatabaseManager(path.join(__dirname, '..', settings1.databasePath));
        await databases['1'].open();
        spreadManagers['1'] = new SpreadManager(path.join(__dirname, '..', settings1.spreadsDbPath));
        await spreadManagers['1'].load();
        console.log('[Init] Account 1 (LLC S Corp) initialized');
    } else {
        console.log('[Init] Account 1 skipped (no credentials)');
    }

    // Account 2 (E*TRADE Portfolio Margin) — DEFAULT
    if (etrade2Config && etrade2Config.consumerKey !== 'YOUR_SECOND_CONSUMER_KEY') {
        etradeClients['2'] = new ETradeClient(etrade2Config.consumerKey, etrade2Config.consumerSecret, etrade2Config.sandboxMode);
        databases['2'] = new DatabaseManager(path.join(__dirname, '..', settings2.databasePath));
        await databases['2'].open();
        spreadManagers['2'] = new SpreadManager(path.join(__dirname, '..', settings2.spreadsDbPath));
        await spreadManagers['2'].load();
        console.log('[Init] Account 2 (Portfolio Margin) initialized');
    } else {
        console.log('[Init] Account 2 skipped (no credentials)');
    }
}

// In-memory cached data per account
const accountData = {
    '1': {
        cachedTargetAccount: null,
        balanceData: null,
        currentPositions: null,
        currentLots: null,
        currentOrders: null,
        currentSpreadData: null,
        currentOptionChainsData: null,
        lastRefresh: null,
        refreshCount: 0,
    },
    '2': {
        cachedTargetAccount: null,
        balanceData: null,
        currentPositions: null,
        currentLots: null,
        currentOrders: null,
        currentSpreadData: null,
        currentOptionChainsData: null,
        lastRefresh: null,
        refreshCount: 0,
    },
};

// Auto-refresh timers
const refreshTimers = {};

// ─────────────────────────────────────────────
// EXPRESS APP
// ─────────────────────────────────────────────

const app = express();
const server = http.createServer(app);

app.use(express.json({ limit: '10mb' }));

// ── Login configuration ──
// In config.ini under [LOGIN] section:
//   enabled = true/false  (default: true)
//   users = singam:Ravi123,admin:Admin456
function getLoginConfig() {
    // Check both config files for [LOGIN] section
    const loginSection = (config1.config && config1.config.LOGIN) || (config2.config && config2.config.LOGIN) || {};
    const enabled = loginSection.enabled !== undefined ? String(loginSection.enabled).toLowerCase() !== 'false' : true;
    const usersStr = loginSection.users || 'singam:Ravi123';
    const users = {};
    usersStr.split(',').forEach(pair => {
        const [u, p] = pair.trim().split(':');
        if (u && p) users[u.trim()] = p.trim();
    });
    return { enabled, users };
}

app.get('/api/login-config', (req, res) => {
    const lc = getLoginConfig();
    res.json({ success: true, enabled: lc.enabled });
});

app.post('/api/login', (req, res) => {
    const { username, password } = req.body;
    const lc = getLoginConfig();
    if (!lc.enabled) return res.json({ success: true });
    if (lc.users[username] === password) {
        console.log(`[Auth] User '${username}' logged in`);
        return res.json({ success: true });
    }
    console.log(`[Auth] Login failed for '${username}'`);
    res.json({ success: false, error: 'Invalid username or password' });
});
app.use(cookieParser());
app.use(session({
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: { secure: false, httpOnly: true, maxAge: 24 * 60 * 60 * 1000 },
}));

// Serve static frontend
app.use(express.static(path.join(__dirname, '..', 'client')));

// ─────────────────────────────────────────────
// WEBSOCKET
// ─────────────────────────────────────────────

const wss = new WebSocketServer({ server, path: '/ws' });
const wsClients = new Set();

wss.on('connection', (ws) => {
    wsClients.add(ws);
    console.log(`[WS] Client connected (${wsClients.size} total)`);

    ws.on('close', () => {
        wsClients.delete(ws);
        console.log(`[WS] Client disconnected (${wsClients.size} total)`);
    });
});

function broadcast(type, data) {
    const msg = JSON.stringify({ type, data, timestamp: new Date().toISOString() });
    for (const ws of wsClients) {
        if (ws.readyState === ws.OPEN) {
            ws.send(msg);
        }
    }
}

// ─────────────────────────────────────────────
// HELPER: Wrap async route handlers
// ─────────────────────────────────────────────

function asyncHandler(fn) {
    return (req, res, next) => {
        Promise.resolve(fn(req, res, next)).catch(next);
    };
}

function getClient(accountNum) {
    const client = etradeClients[accountNum];
    if (!client) throw new Error(`Account ${accountNum} not configured`);
    return client;
}

function requireAuth(accountNum) {
    const client = getClient(accountNum);
    if (!client.isAuthenticated) throw new Error(`Account ${accountNum} not authenticated`);
    return client;
}

// ─────────────────────────────────────────────
// API ROUTES: Configuration
// ─────────────────────────────────────────────

app.get('/api/config', (req, res) => {
    res.json({
        success: true,
        data: {
            accounts: {
                '1': {
                    name: settings1?.accountFilter || 'LLC S Corporation',
                    configured: !!etradeClients['1'],
                    browser: etrade1Config?.authBrowser || 'firefox',
                },
                '2': {
                    name: 'E*TRADE Portfolio Margin',
                    configured: !!etradeClients['2'],
                    browser: etrade2Config?.authBrowser || 'chrome',
                },
            },
            defaultAccount: '2',
            scanner: config2.config ? config2.getScannerConfig() : config1.config ? config1.getScannerConfig() : {},
            display: {
                ...(config2.config?.DISPLAY || config1.config?.DISPLAY || {}),
            },
        },
    });
});

app.get('/api/status/:accountNum', (req, res) => {
    const { accountNum } = req.params;
    const client = etradeClients[accountNum];
    res.json({
        success: true,
        data: {
            configured: !!client,
            ...( client ? client.getStatus() : { isAuthenticated: false, hasCredentials: false }),
            lastRefresh: accountData[accountNum]?.lastRefresh,
            refreshCount: accountData[accountNum]?.refreshCount || 0,
        },
    });
});

// ─────────────────────────────────────────────
// API ROUTES: Authentication
// ─────────────────────────────────────────────

app.post('/api/auth/:accountNum/start', asyncHandler(async (req, res) => {
    const { accountNum } = req.params;
    const client = getClient(accountNum);

    const result = await client.getRequestToken();
    if (result.success) {
        console.log(`[Auth] Account ${accountNum}: Authorization URL generated`);
    }
    res.json({ success: result.success, data: result });
}));

app.post('/api/auth/:accountNum/complete', asyncHandler(async (req, res) => {
    const { accountNum } = req.params;
    const { verifierCode } = req.body;

    console.log(`[Auth] Complete auth for account ${accountNum}, verifierCode: "${verifierCode}" (type: ${typeof verifierCode}, length: ${verifierCode?.length})`);

    if (!verifierCode) {
        return res.status(400).json({ success: false, error: 'Verifier code required' });
    }

    const client = getClient(accountNum);
    const result = await client.getAccessToken(verifierCode.trim());

    if (result.success) {
        console.log(`[Auth] Account ${accountNum}: Authentication successful!`);
        // Start auto-refresh
        startAutoRefresh(accountNum);
        // Do initial data fetch
        await fetchAllData(accountNum);
    }

    res.json({ success: result.success, error: result.error });
}));

app.post('/api/auth/:accountNum/renew', asyncHandler(async (req, res) => {
    const { accountNum } = req.params;
    const client = requireAuth(accountNum);
    const result = await client.renewAccessToken();
    res.json(result);
}));

// ─────────────────────────────────────────────
// API ROUTES: Account Data
// ─────────────────────────────────────────────

app.get('/api/accounts/:accountNum', asyncHandler(async (req, res) => {
    const { accountNum } = req.params;
    const client = requireAuth(accountNum);

    // Use cached if available
    if (accountData[accountNum].cachedTargetAccount) {
        return res.json({ success: true, data: accountData[accountNum].cachedTargetAccount, cached: true });
    }

    const accounts = await client.getAccounts();
    const configObj = accountNum === '1' ? config1 : config2;
    const filter = configObj.get('SETTINGS', 'account_filter', '');

    // Apply account filter
    let targetAccount = accounts[0]; // Default to first
    if (filter) {
        targetAccount = accounts.find(a =>
            (a.accountDesc || '').includes(filter) ||
            (a.accountName || '').includes(filter)
        ) || accounts[0];
    }

    accountData[accountNum].cachedTargetAccount = targetAccount;

    res.json({ success: true, data: targetAccount });
}));

app.get('/api/balances/:accountNum', asyncHandler(async (req, res) => {
    const { accountNum } = req.params;

    // Return cached data if available
    if (accountData[accountNum].balanceData) {
        return res.json({ success: true, data: accountData[accountNum].balanceData, cached: true });
    }

    const client = requireAuth(accountNum);
    const account = accountData[accountNum].cachedTargetAccount;
    if (!account) {
        return res.status(400).json({ success: false, error: 'No account selected. Fetch accounts first.' });
    }

    const balances = await client.getAccountBalances(account.accountIdKey);
    accountData[accountNum].balanceData = balances;

    res.json({ success: true, data: balances });
}));

app.get('/api/positions/:accountNum', asyncHandler(async (req, res) => {
    const { accountNum } = req.params;

    if (accountData[accountNum].currentPositions) {
        return res.json({ success: true, data: accountData[accountNum].currentPositions, cached: true });
    }

    const client = requireAuth(accountNum);
    const account = accountData[accountNum].cachedTargetAccount;
    if (!account) return res.status(400).json({ success: false, error: 'No account selected' });

    const positions = await client.getPositions(account.accountIdKey);
    accountData[accountNum].currentPositions = positions;

    res.json({ success: true, data: positions });
}));

app.get('/api/lots/:accountNum', asyncHandler(async (req, res) => {
    const { accountNum } = req.params;

    if (accountData[accountNum].currentLots) {
        return res.json({ success: true, data: accountData[accountNum].currentLots, cached: true });
    }

    const client = requireAuth(accountNum);
    const account = accountData[accountNum].cachedTargetAccount;
    if (!account) return res.status(400).json({ success: false, error: 'No account selected' });

    const positions = accountData[accountNum].currentPositions || await client.getPositions(account.accountIdKey);
    const lots = await client.getAllLots(account.accountIdKey, positions);
    accountData[accountNum].currentLots = lots;

    res.json({ success: true, data: lots });
}));

app.get('/api/orders/:accountNum', asyncHandler(async (req, res) => {
    const { accountNum } = req.params;
    const days = parseInt(req.query.days) || 30;
    const status = req.query.status || 'EXECUTED,OPEN';

    if (accountData[accountNum].currentOrders) {
        return res.json({ success: true, data: accountData[accountNum].currentOrders, cached: true });
    }

    const client = requireAuth(accountNum);
    const account = accountData[accountNum].cachedTargetAccount;
    if (!account) return res.status(400).json({ success: false, error: 'No account selected' });

    const orders = await client.getOrders(account.accountIdKey, days, status);
    accountData[accountNum].currentOrders = orders;

    res.json({ success: true, data: orders });
}));

// ─────────────────────────────────────────────
// API ROUTES: Option Chains
// ─────────────────────────────────────────────

app.get('/api/option-chains/:accountNum', asyncHandler(async (req, res) => {
    const { accountNum } = req.params;
    const { symbol, expiryYear, expiryMonth, expiryDay } = req.query;

    const client = requireAuth(accountNum);
    const chains = await client.getOptionChains(symbol || 'NDX', expiryYear, expiryMonth, expiryDay);

    // Cache the latest chains
    accountData[accountNum].currentOptionChainsData = chains;

    res.json({ success: true, data: chains });
}));

app.get('/api/option-expiries/:accountNum', asyncHandler(async (req, res) => {
    const { accountNum } = req.params;
    const { symbol } = req.query;

    const client = requireAuth(accountNum);
    const expiries = await client.getOptionExpiries(symbol || 'NDX');

    res.json({ success: true, data: expiries });
}));

// Cached option chains bundle (pre-fetched by server refresh)
app.get('/api/option-chains-bundle/:accountNum', (req, res) => {
    const { accountNum } = req.params;
    const bundle = accountData[accountNum]?.optionChainsBundle;
    if (bundle) {
        res.json({ success: true, data: bundle });
    } else {
        res.json({ success: false, error: 'No option chains data available yet' });
    }
});

app.get('/api/quote/:accountNum', asyncHandler(async (req, res) => {
    const { accountNum } = req.params;
    const { symbols } = req.query;

    const client = requireAuth(accountNum);
    const quotes = await client.getQuote(symbols);

    res.json({ success: true, data: quotes });
}));

// ─────────────────────────────────────────────
// API ROUTES: Order Entry
// ─────────────────────────────────────────────

app.post('/api/orders/:accountNum/preview', asyncHandler(async (req, res) => {
    const { accountNum } = req.params;
    const client = requireAuth(accountNum);
    const account = accountData[accountNum].cachedTargetAccount;
    if (!account) return res.status(400).json({ success: false, error: 'No account selected' });

    const result = await client.previewOrder(account.accountIdKey, req.body);
    res.json({ success: true, data: result });
}));

app.post('/api/orders/:accountNum/place', asyncHandler(async (req, res) => {
    const { accountNum } = req.params;
    const { orderPayload, previewIds } = req.body;

    const client = requireAuth(accountNum);
    const account = accountData[accountNum].cachedTargetAccount;
    if (!account) return res.status(400).json({ success: false, error: 'No account selected' });

    const result = await client.placeOrder(account.accountIdKey, orderPayload, previewIds);
    res.json({ success: true, data: result });
}));

// ─────────────────────────────────────────────
// API ROUTES: Spread Management
// ─────────────────────────────────────────────

app.get('/api/spreads/:accountNum/active', asyncHandler(async (req, res) => {
    const { accountNum } = req.params;
    const sm = spreadManagers[accountNum];
    if (!sm) return res.status(400).json({ success: false, error: 'Spread manager not initialized' });

    const accountId = accountData[accountNum].cachedTargetAccount?.accountIdKey || accountNum;
    const spreads = sm.getActiveSpreads(accountId);

    res.json({ success: true, data: spreads });
}));

app.get('/api/spreads/:accountNum/closed', asyncHandler(async (req, res) => {
    const { accountNum } = req.params;
    const sm = spreadManagers[accountNum];
    if (!sm) return res.status(400).json({ success: false, error: 'Spread manager not initialized' });

    const filters = {
        accountId: accountData[accountNum].cachedTargetAccount?.accountIdKey,
        symbol: req.query.symbol,
        optionType: req.query.optionType,
        closedAfter: req.query.closedAfter,
        closedBefore: req.query.closedBefore,
    };

    const spreads = sm.getClosedSpreads(filters);
    res.json({ success: true, data: spreads });
}));

app.get('/api/spreads/:accountNum/details/:spreadId', asyncHandler(async (req, res) => {
    const { accountNum, spreadId } = req.params;
    const sm = spreadManagers[accountNum];
    if (!sm) return res.status(400).json({ success: false, error: 'Spread manager not initialized' });

    const details = sm.getClosedSpreadDetails(spreadId);
    res.json({ success: true, data: details });
}));

app.get('/api/spreads/:accountNum/logs/:spreadId', asyncHandler(async (req, res) => {
    const { accountNum, spreadId } = req.params;
    const limit = parseInt(req.query.limit) || 50;
    const sm = spreadManagers[accountNum];
    if (!sm) return res.status(400).json({ success: false, error: 'Spread manager not initialized' });

    const logs = sm.getLogs(spreadId, limit);
    res.json({ success: true, data: logs });
}));

app.get('/api/spreads/:accountNum/snapshots/:spreadId', asyncHandler(async (req, res) => {
    const { accountNum, spreadId } = req.params;
    const limit = parseInt(req.query.limit) || 100;
    const sm = spreadManagers[accountNum];
    if (!sm) return res.status(400).json({ success: false, error: 'Spread manager not initialized' });

    const snapshots = sm.getPriceSnapshots(spreadId, limit);
    res.json({ success: true, data: snapshots });
}));

app.post('/api/spreads/:accountNum/margin/:spreadId', asyncHandler(async (req, res) => {
    const { accountNum, spreadId } = req.params;
    const { marginValue } = req.body;
    const sm = spreadManagers[accountNum];
    if (!sm) return res.status(400).json({ success: false, error: 'Spread manager not initialized' });

    const result = sm.setMargin(spreadId, marginValue);
    res.json(result);
}));

app.post('/api/spreads/:accountNum/note/:spreadId', asyncHandler(async (req, res) => {
    const { accountNum, spreadId } = req.params;
    const { note } = req.body;
    const sm = spreadManagers[accountNum];
    if (!sm) return res.status(400).json({ success: false, error: 'Spread manager not initialized' });

    const result = sm.addNote(spreadId, note);
    res.json(result);
}));

// ─────────────────────────────────────────────
// API ROUTES: Database Queries
// ─────────────────────────────────────────────

app.post('/api/query/:accountNum/data', asyncHandler(async (req, res) => {
    const { accountNum } = req.params;
    const { sql } = req.body;

    const db = databases[accountNum];
    if (!db) return res.status(400).json({ success: false, error: 'Database not initialized' });

    const result = db.rawQuery(sql);
    res.json(result);
}));

app.post('/api/query/:accountNum/spreads', asyncHandler(async (req, res) => {
    const { accountNum } = req.params;
    const { sql } = req.body;

    const sm = spreadManagers[accountNum];
    if (!sm) return res.status(400).json({ success: false, error: 'Spread database not initialized' });

    const result = sm.rawQuery(sql);
    res.json(result);
}));

// ─────────────────────────────────────────────
// API ROUTES: API Logs
// ─────────────────────────────────────────────

app.get('/api/logs/:accountNum', asyncHandler(async (req, res) => {
    const { accountNum } = req.params;
    const limit = parseInt(req.query.limit) || 100;

    const db = databases[accountNum];
    if (!db) return res.json({ success: true, data: [] });

    const logs = db.getApiLogs(limit);
    res.json({ success: true, data: logs });
}));

// ─────────────────────────────────────────────
// API ROUTES: Manual Refresh
// ─────────────────────────────────────────────

app.post('/api/refresh/:accountNum', asyncHandler(async (req, res) => {
    const { accountNum } = req.params;

    try {
        await fetchAllData(accountNum);
        res.json({ success: true, data: accountData[accountNum] });
    } catch (error) {
        res.json({ success: false, error: error.message });
    }
}));

// ─────────────────────────────────────────────
// CATCH-ALL: Serve frontend for SPA routes
// ─────────────────────────────────────────────

app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'client', 'index.html'));
});

// ─────────────────────────────────────────────
// ERROR HANDLER
// ─────────────────────────────────────────────

app.use((err, req, res, next) => {
    console.error('[Server Error]', err.message);
    res.status(err.status || 500).json({
        success: false,
        error: err.message || 'Internal server error',
    });
});

// ─────────────────────────────────────────────
// AUTO-REFRESH ENGINE
// ─────────────────────────────────────────────

async function fetchAllData(accountNum) {
    const client = etradeClients[accountNum];
    if (!client || !client.isAuthenticated) return;

    const data = accountData[accountNum];
    const startTime = Date.now();

    console.log(`[Refresh] Account ${accountNum}: Starting data fetch...`);

    try {
        // 1. Get accounts (first time only)
        if (!data.cachedTargetAccount) {
            const accounts = await client.getAccounts();
            const configObj = accountNum === '1' ? config1 : config2;
            const filter = configObj.get('SETTINGS', 'account_filter', '');
            data.cachedTargetAccount = filter
                ? accounts.find(a => (a.accountDesc || '').includes(filter)) || accounts[0]
                : accounts[0];
        }

        const accountIdKey = data.cachedTargetAccount.accountIdKey;

        // 2. Parallel fetch
        const [balances, positions, orders] = await Promise.allSettled([
            client.getAccountBalances(accountIdKey),
            client.getPositions(accountIdKey),
            client.getOrders(accountIdKey, 30, 'EXECUTED,OPEN'),
        ]);

        data.balanceData = balances.status === 'fulfilled' ? balances.value : data.balanceData;
        data.currentPositions = positions.status === 'fulfilled' ? positions.value : data.currentPositions;
        data.currentOrders = orders.status === 'fulfilled' ? orders.value : data.currentOrders;

        // 3. Fetch lots (throttled) if positions available
        if (data.currentPositions && data.currentPositions.length > 0) {
            try {
                data.currentLots = await client.getAllLots(accountIdKey, data.currentPositions);
            } catch (err) {
                console.warn(`[Refresh] Lots fetch failed: ${err.message}`);
            }
        }

        // 4. Fetch option chains bundle for NDX (all expiries within 30 days)
        try {
            const expiries = await client.getOptionExpiries('NDX');
            const expiryArr = Array.isArray(expiries) ? expiries : [expiries].filter(Boolean);
            const cutoff = new Date(); cutoff.setDate(cutoff.getDate() + 30);
            const toFetch = expiryArr.filter(x => new Date(x.year, x.month - 1, x.day) <= cutoff);
            
            const allChains = [];
            let underlyingPrice = null;
            for (const x of toFetch) {
                try {
                    const chain = await client.getOptionChains('NDX', x.year, x.month, x.day);
                    if (chain) {
                        let pairs = chain.OptionPair || chain.OptionChainResponse?.OptionPair || [];
                        if (!Array.isArray(pairs)) pairs = [pairs];
                        if (!underlyingPrice) {
                            underlyingPrice = chain.QuoteData?.All?.lastTrade || chain.nearPrice || null;
                        }
                        const label = `${String(x.month).padStart(2,'0')}/${String(x.day).padStart(2,'0')}/${x.year}${x.expiryType ? ' (' + x.expiryType + ')' : ''}`;
                        allChains.push({ expiryDate: x, expiryLabel: label, optionPairs: pairs.filter(Boolean) });
                    }
                } catch (e) { console.warn(`[Refresh] Chain fetch ${x.month}/${x.day}/${x.year} failed: ${e.message}`); }
                // Small delay to avoid rate limiting
                if (toFetch.indexOf(x) < toFetch.length - 1) await new Promise(r => setTimeout(r, 300));
            }
            data.optionChainsBundle = { sym: 'NDX', allChains, underlyingPrice, expiries: expiryArr, timestamp: Date.now() };
            console.log(`[Refresh] Option chains: ${allChains.length} expiries fetched, NDX=$${underlyingPrice?.toFixed(2) || '?'}`);
        } catch (err) {
            console.warn(`[Refresh] Option chains fetch failed: ${err.message}`);
        }

        // 5. Process spreads through database
        if (spreadManagers[accountNum] && data.currentLots) {
            try {
                const result = spreadManagers[accountNum].processSpreads(
                    accountIdKey,
                    data.currentLots,
                    data.currentOrders || []
                );
                data.currentSpreadData = spreadManagers[accountNum].getActiveSpreads(accountIdKey);
            } catch (err) {
                console.warn(`[Refresh] Spread processing failed: ${err.message}`);
            }
        }

        data.lastRefresh = new Date().toISOString();
        data.refreshCount++;

        const duration = Date.now() - startTime;
        console.log(`[Refresh] Account ${accountNum}: Complete in ${duration}ms (cycle #${data.refreshCount})`);

        // Log refresh
        if (databases[accountNum]) {
            databases[accountNum].logRefresh(accountNum, {
                balances: balances.status === 'fulfilled',
                positions: positions.status === 'fulfilled',
                lots: !!data.currentLots,
                orders: orders.status === 'fulfilled',
                chains: !!data.currentOptionChainsData,
            });
        }

        // Broadcast to WebSocket clients
        broadcast('refresh', {
            accountNum,
            refreshCount: data.refreshCount,
            lastRefresh: data.lastRefresh,
            hasBalances: !!data.balanceData,
            hasPositions: !!data.currentPositions,
            hasLots: !!data.currentLots,
            hasOrders: !!data.currentOrders,
            hasOptionChainsBundle: !!data.optionChainsBundle,
            duration,
        });

    } catch (error) {
        console.error(`[Refresh] Account ${accountNum} error:`, error.message);
        broadcast('error', { accountNum, error: error.message });
    }
}

function startAutoRefresh(accountNum) {
    // Clear any existing timer
    if (refreshTimers[accountNum]) {
        clearInterval(refreshTimers[accountNum]);
    }

    const configObj = accountNum === '1' ? config1 : config2;
    const interval = (configObj.config ? configObj.getInt('SETTINGS', 'refresh_interval', 60) : 60) * 1000;

    console.log(`[Refresh] Auto-refresh started for Account ${accountNum} every ${interval / 1000}s`);

    refreshTimers[accountNum] = setInterval(() => {
        fetchAllData(accountNum);
    }, interval);
}

function stopAutoRefresh(accountNum) {
    if (refreshTimers[accountNum]) {
        clearInterval(refreshTimers[accountNum]);
        delete refreshTimers[accountNum];
        console.log(`[Refresh] Auto-refresh stopped for Account ${accountNum}`);
    }
}

// ─────────────────────────────────────────────
// MARKET HOURS UTILITY
// ─────────────────────────────────────────────

function isMarketOpen() {
    const now = new Date();
    const eastern = new Date(now.toLocaleString('en-US', { timeZone: 'America/New_York' }));
    const day = eastern.getDay();
    if (day === 0 || day === 6) return false;

    const hours = eastern.getHours();
    const minutes = eastern.getMinutes();
    const timeValue = hours * 60 + minutes;
    if (timeValue < 570 || timeValue >= 960) return false;

    const dateStr = eastern.toISOString().split('T')[0];
    const holidays = [
        '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25',
        '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-11-27',
        '2026-12-24', '2026-12-25',
    ];
    if (holidays.includes(dateStr)) return false;

    return true;
}

app.get('/api/market-status', (req, res) => {
    res.json({ success: true, data: { isOpen: isMarketOpen() } });
});

// ─────────────────────────────────────────────
// START SERVER
// ─────────────────────────────────────────────

// ─────────────────────────────────────────────
// START SERVER (async to allow DB init)
// ─────────────────────────────────────────────

async function startServer() {
    // Initialize databases (async for sql.js WASM loading)
    await initDatabases();

    server.listen(PORT, () => {
        console.log('');
        console.log('╔══════════════════════════════════════════════════╗');
        console.log('║  E*TRADE Account Monitor v5.22.2 - Web Edition  ║');
        console.log('╠══════════════════════════════════════════════════╣');
        console.log(`║  Server:    http://localhost:${PORT}                ║`);
        console.log(`║  WebSocket: ws://localhost:${PORT}/ws               ║`);
        console.log(`║  Market:    ${isMarketOpen() ? 'OPEN  ' : 'CLOSED'}                           ║`);
        console.log(`║  Account 1: ${etradeClients['1'] ? 'Configured' : 'Not configured'}                     ║`);
        console.log(`║  Account 2: ${etradeClients['2'] ? 'Configured' : 'Not configured'}                     ║`);
        console.log('╚══════════════════════════════════════════════════╝');
        console.log('');
    });
}

startServer().catch(err => {
    console.error('[Fatal] Startup failed:', err);
    process.exit(1);
});

// ─────────────────────────────────────────────
// GRACEFUL SHUTDOWN
// ─────────────────────────────────────────────

async function gracefulShutdown(signal) {
    console.log(`\n[Shutdown] ${signal} received, shutting down gracefully...`);
    stopAutoRefresh('1');
    stopAutoRefresh('2');

    // Close E*TRADE connections
    for (const [num, client] of Object.entries(clients)) {
        if (client && client.isAuthenticated) {
            try {
                console.log(`[Shutdown] Revoking access token for account ${num}...`);
                // E*TRADE doesn't have explicit revoke, but we can clean up
                client.isAuthenticated = false;
                client.accessToken = null;
                client.accessTokenSecret = null;
                console.log(`[Shutdown] Account ${num} disconnected`);
            } catch (e) {
                console.error(`[Shutdown] Error disconnecting account ${num}:`, e.message);
            }
        }
    }

    // Close databases
    if (databases['1']) databases['1'].close();
    if (databases['2']) databases['2'].close();
    if (spreadManagers['1']) spreadManagers['1'].close();
    if (spreadManagers['2']) spreadManagers['2'].close();
    console.log('[Shutdown] Databases saved and closed');

    server.close(() => {
        console.log('[Shutdown] Server closed');
        process.exit(0);
    });

    // Force exit after 5 seconds if graceful shutdown hangs
    setTimeout(() => { console.log('[Shutdown] Forced exit'); process.exit(1); }, 5000);
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
