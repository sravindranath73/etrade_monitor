/**
 * config-parser.js
 * Parses INI config files for E*TRADE Monitor
 */

const fs = require('fs');
const path = require('path');
const ini = require('ini');

class ConfigParser {
    constructor(configPath) {
        this.configPath = configPath;
        this.config = null;
    }

    load() {
        try {
            const raw = fs.readFileSync(this.configPath, 'utf-8');
            this.config = ini.parse(raw);
            console.log(`[Config] Loaded: ${this.configPath}`);
            return this.config;
        } catch (err) {
            console.error(`[Config] Failed to load ${this.configPath}:`, err.message);
            throw err;
        }
    }

    get(section, key, defaultValue = null) {
        if (!this.config) this.load();
        const sec = this.config[section];
        if (!sec) return defaultValue;
        const val = sec[key];
        return val !== undefined ? val : defaultValue;
    }

    getBoolean(section, key, defaultValue = false) {
        const val = this.get(section, key);
        if (val === null) return defaultValue;
        return val === 'true' || val === '1' || val === true;
    }

    getInt(section, key, defaultValue = 0) {
        const val = this.get(section, key);
        if (val === null) return defaultValue;
        const parsed = parseInt(val, 10);
        return isNaN(parsed) ? defaultValue : parsed;
    }

    getList(section, key, defaultValue = []) {
        const val = this.get(section, key);
        if (val === null) return defaultValue;
        return val.split(',').map(s => s.trim()).filter(Boolean);
    }

    // Parse column definitions like "Label:field,Label2:field2"
    getColumnDefs(section, key) {
        const val = this.get(section, key, '');
        if (!val) return [];
        return val.split(',').map(pair => {
            const [label, field] = pair.split(':');
            return { label: label.trim(), field: field.trim() };
        });
    }

    getEtradeConfig() {
        return {
            consumerKey: this.get('ETRADE', 'consumer_key'),
            consumerSecret: this.get('ETRADE', 'consumer_secret'),
            sandboxMode: this.getBoolean('ETRADE', 'sandbox_mode', false),
            authBrowser: this.get('ETRADE', 'auth_browser', 'chrome'),
        };
    }

    getSettingsConfig() {
        return {
            refreshInterval: this.getInt('SETTINGS', 'refresh_interval', 60),
            databasePath: this.get('SETTINGS', 'database_path', 'data/etrade_data.db'),
            spreadsDbPath: this.get('SETTINGS', 'spreads_db_path', 'data/spreads.db'),
            ordersDays: this.getInt('SETTINGS', 'orders_days', 30),
            ordersStatus: this.get('SETTINGS', 'orders_status', 'EXECUTED,OPEN'),
            accountFilter: this.get('SETTINGS', 'account_filter', ''),
        };
    }

    getDebugConfig() {
        return {
            logAccounts: this.getBoolean('DEBUG', 'log_accounts'),
            logBalances: this.getBoolean('DEBUG', 'log_balances'),
            logPositions: this.getBoolean('DEBUG', 'log_positions'),
            logLots: this.getBoolean('DEBUG', 'log_lots'),
            logOrders: this.getBoolean('DEBUG', 'log_orders'),
            logOptionChains: this.getBoolean('DEBUG', 'log_option_chains'),
        };
    }

    getScannerConfig() {
        return {
            refreshInterval: this.getInt('SCANNER', 'refresh_interval', 20),
            defaultSymbol: this.get('SCANNER', 'default_symbol', 'NDX'),
            defaultStrikesAbove: this.getList('SCANNER', 'default_strikes_above').map(Number),
            defaultStrikesBelow: this.getList('SCANNER', 'default_strikes_below').map(Number),
            weeksToShow: this.getInt('SCANNER', 'weeks_to_show', 4),
        };
    }

    toJSON() {
        return {
            etrade: this.getEtradeConfig(),
            settings: this.getSettingsConfig(),
            debug: this.getDebugConfig(),
            scanner: this.getScannerConfig(),
        };
    }
}

module.exports = ConfigParser;
