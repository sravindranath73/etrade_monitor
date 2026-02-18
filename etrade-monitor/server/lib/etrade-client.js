/**
 * etrade-client.js
 * E*TRADE API wrapper with OAuth 1.0a authentication
 * 
 * Based on the working Electron version. Key differences from earlier attempts:
 *   - Uses Node.js native 'crypto' for HMAC-SHA1 (NOT crypto-js)
 *   - OAuth URLs hardcoded to production (api.etrade.com) for auth
 *   - oauth_callback & oauth_verifier passed in data{} (signed in header)
 *   - Accept header included on OAuth requests
 *   - 30s timeout on all requests
 */

const axios = require('axios');
const OAuth = require('oauth-1.0a');
const crypto = require('crypto');

const BASE_URLS = {
    production: 'https://api.etrade.com',
    sandbox: 'https://apisb.etrade.com',
};

// OAuth endpoints are ALWAYS production, even for sandbox data
const OAUTH_REQUEST_TOKEN_URL = 'https://api.etrade.com/oauth/request_token';
const OAUTH_ACCESS_TOKEN_URL = 'https://api.etrade.com/oauth/access_token';
const OAUTH_RENEW_URL = 'https://api.etrade.com/oauth/renew_access_token';
const AUTH_URL = 'https://us.etrade.com/e/t/etws/authorize';

class ETradeClient {
    constructor(consumerKey, consumerSecret, sandboxMode = false) {
        this.consumerKey = consumerKey;
        this.consumerSecret = consumerSecret;
        this.baseUrl = sandboxMode ? BASE_URLS.sandbox : BASE_URLS.production;
        this.sandboxMode = sandboxMode;

        // OAuth tokens
        this.requestToken = null;
        this.requestTokenSecret = null;
        this.accessToken = null;
        this.accessTokenSecret = null;
        this.isAuthenticated = false;

        // OAuth 1.0a — Node.js native crypto (matches working Electron app)
        this.oauth = OAuth({
            consumer: {
                key: this.consumerKey,
                secret: this.consumerSecret,
            },
            signature_method: 'HMAC-SHA1',
            hash_function(base_string, key) {
                return crypto
                    .createHmac('sha1', key)
                    .update(base_string)
                    .digest('base64');
            },
        });

        // Rate limiting
        this.lastRequestTime = 0;
        this.minRequestInterval = 250;
    }

    // ─────────────────────────────────────────────
    // OAUTH FLOW
    // ─────────────────────────────────────────────

    async getRequestToken() {
        // Warmup: ping E*TRADE to wake up their server (reduces 404s)
        try {
            await axios.get('https://api.etrade.com', {
                timeout: 5000, validateStatus: () => true,
                headers: { 'User-Agent': 'ETrade-Monitor/5.22' }
            });
        } catch (e) {
            // Connection reset / hang up is fine — server responded
        }

        const maxRetries = 4;
        for (let attempt = 0; attempt < maxRetries; attempt++) {
            const request_data = {
                url: OAUTH_REQUEST_TOKEN_URL,
                method: 'GET',
                data: { oauth_callback: 'oob' },
            };

            const headers = this.oauth.toHeader(this.oauth.authorize(request_data));

            try {
                const response = await axios.get(OAUTH_REQUEST_TOKEN_URL, {
                    headers: {
                        ...headers,
                        'Accept': 'application/json',
                    },
                    timeout: 30000,
                });

                const params = new URLSearchParams(response.data);
                this.requestToken = params.get('oauth_token');
                this.requestTokenSecret = params.get('oauth_token_secret');

                if (!this.requestToken) {
                    throw new Error('Failed to get request token from response');
                }

                const authUrl = `${AUTH_URL}?key=${this.consumerKey}&token=${this.requestToken}`;

                console.log('[OAuth] ✓ Request token obtained' + (attempt > 0 ? ` (attempt ${attempt + 1})` : ''));
                console.log('[OAuth] Authorization URL:', authUrl);

                return { success: true, authUrl, token: this.requestToken };
            } catch (error) {
                const status = error.response?.status;
                const isRetryable = status === 404 || status >= 500 || !error.response;

                if (isRetryable && attempt < maxRetries - 1) {
                    const waitMs = Math.pow(2, attempt) * 1000; // 1s, 2s, 4s
                    console.log(`[OAuth] Request token attempt ${attempt + 1} failed (${status || 'network error'}), retrying in ${waitMs}ms...`);
                    await new Promise(r => setTimeout(r, waitMs));
                    continue;
                }

                console.error('[OAuth] Request token error:', error.response?.data || error.message);
                return { success: false, error: error.response?.data || error.message };
            }
        }
    }

    async getAccessToken(verifierCode) {
        if (!this.requestToken || !this.requestTokenSecret) {
            return { success: false, error: 'No request token. Call getRequestToken() first.' };
        }

        console.log(`[OAuth] getAccessToken called with verifier: "${verifierCode}"`);
        console.log(`[OAuth] requestToken: "${this.requestToken}"`);
        console.log(`[OAuth] requestTokenSecret: "${this.requestTokenSecret}"`);
        console.log(`[OAuth] URL: ${OAUTH_ACCESS_TOKEN_URL}`);

        const token = {
            key: this.requestToken,
            secret: this.requestTokenSecret,
        };

        const request_data = {
            url: OAUTH_ACCESS_TOKEN_URL,
            method: 'GET',
            data: { oauth_verifier: verifierCode },
        };

        const headers = this.oauth.toHeader(this.oauth.authorize(request_data, token));
        console.log('[OAuth] Authorization header:', JSON.stringify(headers).substring(0, 300));

        try {
            const response = await axios.get(OAUTH_ACCESS_TOKEN_URL, {
                headers: {
                    ...headers,
                    'Accept': 'application/json',
                },
                timeout: 30000,
            });

            const params = new URLSearchParams(response.data);
            this.accessToken = params.get('oauth_token');
            this.accessTokenSecret = params.get('oauth_token_secret');

            if (!this.accessToken) {
                throw new Error('Failed to get access token from response');
            }

            this.isAuthenticated = true;
            console.log('[OAuth] ✓ Access token obtained - authenticated!');

            return { success: true };
        } catch (error) {
            console.error('[OAuth] Access token error:', error.response?.data || error.message);
            return { success: false, error: error.response?.data || error.message };
        }
    }

    async renewAccessToken() {
        if (!this.isAuthenticated) {
            return { success: false, error: 'Not authenticated' };
        }
        try {
            await this._signedGet(OAUTH_RENEW_URL);
            console.log('[OAuth] ✓ Access token renewed');
            return { success: true };
        } catch (error) {
            console.error('[OAuth] Renew error:', error.message);
            this.isAuthenticated = false;
            return { success: false, error: error.message };
        }
    }

    // ─────────────────────────────────────────────
    // API METHODS
    // ─────────────────────────────────────────────

    async getAccounts() {
        const data = await this._signedGet(`${this.baseUrl}/v1/accounts/list.json`);
        return data?.AccountListResponse?.Accounts?.Account || [];
    }

    async getAccountBalances(accountIdKey) {
        const data = await this._signedGet(`${this.baseUrl}/v1/accounts/${accountIdKey}/balance.json?instType=BROKERAGE&realTimeNAV=true`);
        return data?.BalanceResponse || null;
    }

    async getPositions(accountIdKey) {
        const data = await this._signedGet(`${this.baseUrl}/v1/accounts/${accountIdKey}/portfolio.json`);
        const portfolios = data?.PortfolioResponse?.AccountPortfolio;
        if (!portfolios) return [];
        const portArray = Array.isArray(portfolios) ? portfolios : [portfolios];
        let positions = [];
        for (const port of portArray) {
            if (port.Position) {
                positions = positions.concat(Array.isArray(port.Position) ? port.Position : [port.Position]);
            }
        }
        return positions;
    }

    async getPositionLots(accountIdKey, positionId) {
        const data = await this._signedGet(`${this.baseUrl}/v1/accounts/${accountIdKey}/portfolio/${positionId}.json`);
        return data?.PositionLotsResponse?.PositionLot || [];
    }

    async getAllLots(accountIdKey, positions) {
        const CONCURRENCY = 2;
        const INTER_BATCH_DELAY = 500;
        const MAX_RETRIES = 3;
        const allLots = [];
        const batches = this._chunk(positions, CONCURRENCY);
        for (const batch of batches) {
            const results = await Promise.all(
                batch.map(pos => this._fetchWithRetry(() => this.getPositionLots(accountIdKey, pos.positionId), MAX_RETRIES))
            );
            for (let i = 0; i < results.length; i++) {
                const lots = results[i];
                if (lots && lots.length > 0) {
                    lots.forEach(lot => { lot._position = batch[i]; });
                    allLots.push(...lots);
                }
            }
            if (batches.indexOf(batch) < batches.length - 1) {
                await this._sleep(INTER_BATCH_DELAY);
            }
        }
        return allLots;
    }

    async getOrders(accountIdKey, days = 30, status = 'EXECUTED,OPEN') {
        const toDate = new Date();
        const fromDate = new Date();
        fromDate.setDate(fromDate.getDate() - days);
        const formatDate = (d) => {
            const mm = String(d.getMonth() + 1).padStart(2, '0');
            const dd = String(d.getDate()).padStart(2, '0');
            return `${mm}${dd}${d.getFullYear()}`;
        };
        let allOrders = [];
        const statuses = status.split(',').map(s => s.trim());
        for (const st of statuses) {
            let marker = null;
            do {
                let url = `${this.baseUrl}/v1/accounts/${accountIdKey}/orders.json?fromDate=${formatDate(fromDate)}&toDate=${formatDate(toDate)}&status=${st}&count=100`;
                if (marker) url += `&marker=${marker}`;
                try {
                    const data = await this._signedGet(url);
                    const orders = data?.OrdersResponse?.Order;
                    if (orders) { allOrders = allOrders.concat(Array.isArray(orders) ? orders : [orders]); }
                    marker = data?.OrdersResponse?.marker || null;
                } catch (err) {
                    if (err.status === 204) { marker = null; }
                    else { console.error(`[Orders] Error fetching ${st}:`, err.message); marker = null; }
                }
            } while (marker);
        }
        return allOrders;
    }

    async getOptionChains(symbol, expiryYear, expiryMonth, expiryDay) {
        let url = `${this.baseUrl}/v1/market/optionchains.json?symbol=${symbol}`;
        if (expiryYear) url += `&expiryYear=${expiryYear}`;
        if (expiryMonth) url += `&expiryMonth=${expiryMonth}`;
        if (expiryDay) url += `&expiryDay=${expiryDay}`;
        const data = await this._signedGet(url);
        return data?.OptionChainResponse || null;
    }

    async getOptionExpiries(symbol) {
        const url = `${this.baseUrl}/v1/market/optionexpiredate.json?symbol=${symbol}&expiryType=ALL`;
        const data = await this._signedGet(url);
        return data?.OptionExpireDateResponse?.ExpirationDate || [];
    }

    async getQuote(symbols) {
        const symbolStr = Array.isArray(symbols) ? symbols.join(',') : symbols;
        const url = `${this.baseUrl}/v1/market/quote/${symbolStr}.json`;
        const data = await this._signedGet(url);
        return data?.QuoteResponse?.QuoteData || [];
    }

    // ─────────────────────────────────────────────
    // ORDER PLACEMENT
    // ─────────────────────────────────────────────

    async previewOrder(accountIdKey, orderPayload) {
        const url = `${this.baseUrl}/v1/accounts/${accountIdKey}/orders/preview.json`;
        const body = this._buildOrderRequest('PreviewOrderRequest', orderPayload);
        const data = await this._signedPost(url, body);
        return data?.PreviewOrderResponse || null;
    }

    async placeOrder(accountIdKey, orderPayload, previewIds) {
        const url = `${this.baseUrl}/v1/accounts/${accountIdKey}/orders/place.json`;
        const body = this._buildOrderRequest('PlaceOrderRequest', orderPayload, previewIds);
        const data = await this._signedPost(url, body);
        return data?.PlaceOrderResponse || null;
    }

    _buildOrderRequest(requestType, payload, previewIds = null) {
        const instruments = payload.legs.map(leg => ({
            orderAction: leg.orderAction,
            quantity: leg.quantity,
            Product: {
                symbol: this._convertSymbol(leg.symbol),
                securityType: leg.securityType || 'OPTN',
                callPut: leg.callPut,
                strikePrice: leg.strikePrice,
                expiryYear: parseInt(leg.expiryDate.split('-')[0]),
                expiryMonth: parseInt(leg.expiryDate.split('-')[1]),
                expiryDay: parseInt(leg.expiryDate.split('-')[2]),
            },
        }));
        const orderObj = {
            allOrNone: payload.allOrNone ? 'true' : 'false',
            priceType: payload.priceType,
            orderTerm: payload.orderTerm,
            marketSession: 'REGULAR',
            Instrument: instruments,
        };
        if (payload.limitPrice && payload.priceType !== 'MARKET') {
            orderObj.limitPrice = String(payload.limitPrice);
        }
        if (payload.stopPrice) {
            orderObj.stopPrice = String(payload.stopPrice);
        }
        const request = {
            [requestType]: {
                orderType: payload.orderType || 'SPREADS',
                clientOrderId: 'C' + Date.now(),
                Order: [orderObj],
            },
        };
        if (previewIds) { request[requestType].PreviewIds = previewIds; }
        return request;
    }

    _convertSymbol(symbol) {
        return { NDX: 'NDXP', SPX: 'SPXP', RUT: 'RUTP' }[symbol] || symbol;
    }

    // ─────────────────────────────────────────────
    // SIGNED HTTP METHODS
    // ─────────────────────────────────────────────

    async _signedGet(url) {
        await this._rateLimit();
        const token = { key: this.accessToken, secret: this.accessTokenSecret };
        const request_data = { url, method: 'GET' };
        const oauthHeaders = this.oauth.toHeader(this.oauth.authorize(request_data, token));
        const response = await axios.get(url, {
            headers: { ...oauthHeaders, 'Accept': 'application/json', 'Content-Type': 'application/json' },
            timeout: 30000,
        });
        return response.data;
    }

    async _signedPost(url, body) {
        await this._rateLimit();
        const token = { key: this.accessToken, secret: this.accessTokenSecret };
        // CRITICAL: POST body excluded from OAuth signature
        const request_data = { url, method: 'POST' };
        const oauthHeaders = this.oauth.toHeader(this.oauth.authorize(request_data, token));
        const response = await axios.post(url, body, {
            headers: { ...oauthHeaders, 'Content-Type': 'application/json', 'Accept': 'application/json' },
            timeout: 30000,
        });
        return response.data;
    }

    // ─────────────────────────────────────────────
    // UTILITIES
    // ─────────────────────────────────────────────

    async _rateLimit() {
        const now = Date.now();
        const elapsed = now - this.lastRequestTime;
        if (elapsed < this.minRequestInterval) {
            await this._sleep(this.minRequestInterval - elapsed);
        }
        this.lastRequestTime = Date.now();
    }

    async _fetchWithRetry(fn, maxRetries = 3) {
        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            try { return await fn(); }
            catch (error) {
                if (attempt === maxRetries) { console.error(`[Retry] Failed after ${maxRetries}:`, error.message); return []; }
                await this._sleep(1000 * Math.pow(2, attempt - 1));
            }
        }
    }

    _chunk(arr, size) {
        const chunks = [];
        for (let i = 0; i < arr.length; i += size) { chunks.push(arr.slice(i, i + size)); }
        return chunks;
    }

    _sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

    getStatus() {
        return {
            isAuthenticated: this.isAuthenticated,
            hasCredentials: !!(this.consumerKey && this.consumerSecret),
            hasRequestToken: !!this.requestToken,
            hasAccessToken: !!this.accessToken,
        };
    }
}

module.exports = ETradeClient;
