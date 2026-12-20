import React, { useState, useEffect, useCallback } from 'react';
import './App.css';

const API_BASE = 'https://lightbox-derek-ports-jobs.trycloudflare.com'; // Change if your Flask runs elsewhere
const POLL_INTERVAL = 3000; // 3 seconds
const STALE_PRICE_SECONDS = 30; // warn if the bot's price hasn't moved for this long

const clamp = (v, min = 0, max = 100) => Math.min(max, Math.max(min, v));
const num = (v, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

// Adaptive decimals so tiny prices (like CKB) don't show as 0.00
const fmt = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  const a = Math.abs(n);
  if (a >= 100) return n.toFixed(2);
  if (a >= 1) return n.toFixed(4);
  return n.toFixed(8);
};

const MODE_BADGES = {
  live: { cls: 'live', label: '🔴 LIVE' },
  paper: { cls: 'paper', label: '📝 PAPER' },
  dry_run: { cls: 'dry', label: '🧪 DRY RUN' },
};

function App() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState(null);

  const fetchData = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/trade_logs`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setData(json);
      setError(null);
      setLastUpdated(new Date());
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
    const id = setInterval(fetchData, POLL_INTERVAL);
    return () => clearInterval(id);
  }, [fetchData]);

  if (loading) return <div className="loading">Connecting to trading bot…</div>;
  if (error) return <div className="error">API Error: {error}. Is the Flask server running?</div>;
  if (!data) return <div className="error">No data received.</div>;

  const {
    current_status,
    active_positions = [],
    closed_positions = [],
    global_logs = [],
    last_price,
    price_age_sec,
    balance = {},
    order_state = {},
    mode,
  } = data;

  const badge = MODE_BADGES[mode] || MODE_BADGES.dry_run;
  const priceStale = price_age_sec != null && price_age_sec > STALE_PRICE_SECONDS;

  return (
    <div className="app">
      <header className="header">
        <div>
          <h1>CoinDCX Trading Bot</h1>
          <span className={`mode-badge ${badge.cls}`}>{badge.label}</span>
        </div>
        <div className="header-meta">
          <div>Last updated: {lastUpdated?.toLocaleTimeString()}</div>
          {last_price && <div>Last Price: {fmt(last_price)}</div>}
          {priceStale && (
            <div className="stale">⚠ Price feed stale ({Math.round(price_age_sec)}s)</div>
          )}
        </div>
      </header>

      {current_status && (
        <section className="status-bar">
          <strong>Status:</strong> {current_status}
        </section>
      )}

      <div className="grid">
        <BalanceCard balance={balance} />
        <OrderStateCard orderState={order_state} />
      </div>

      <section className="section">
        <h2>Active Positions ({active_positions.length})</h2>
        {active_positions.length === 0 ? (
          <p className="empty">No open positions</p>
        ) : (
          active_positions.map((p) => (
            <PositionCard key={p.id} p={p} globalPrice={last_price} />
          ))
        )}
      </section>

      <section className="section">
        <h2>Closed Trades (last 50)</h2>
        {closed_positions.length === 0 ? (
          <p className="empty">No closed trades yet</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Entry</th>
                  <th>Exit</th>
                  <th>Reason</th>
                  <th>P&L</th>
                  <th>Fees</th>
                </tr>
              </thead>
              <tbody>
                {[...closed_positions].reverse().map((t, i) => (
                  <tr key={i}>
                    <td className={t.type === 'long' ? 'long' : 'short'}>
                      {t.type.toUpperCase()}
                    </td>
                    <td>{fmt(t.entry_price)}</td>
                    <td>{fmt(t.exit_price)}</td>
                    <td>{t.reason}</td>
                    <td className={t.pnl >= 0 ? 'profit' : 'loss'}>
                      {Number(t.pnl).toFixed(4)}
                    </td>
                    <td>{Number(t.fees).toFixed(4)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="section">
        <h2>Trade Logs</h2>
        {global_logs.length === 0 ? (
          <p className="empty">No logs yet</p>
        ) : (
          <div className="logs">
            {[...global_logs].reverse().map((log, i) => (
              <div key={i} className="log-entry">
                {log}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

/* ---------- Position card ---------- */

function PositionCard({ p, globalPrice }) {
  const isLong = p.type === 'long';
  const entry = num(p.entry_price);
  const sl = num(p.stop_loss);
  const target = num(p.target);
  const shares = num(p.shares);
  const price = num(p.last_price ?? globalPrice, entry);

  // Unrealized P&L computed from the live price (the API's p.pnl stays 0 until exit)
  const unrealized = (isLong ? price - entry : entry - price) * shares;

  const risk = Math.abs(entry - sl);
  const reward = Math.abs(target - entry);
  const rr = risk > 0 ? reward / risk : 0;

  // Optional fields — shown only if your API sends them
  const lots = p.lots ?? p.shares;
  const capital = p.invested ?? p.capital_used ?? entry * shares;
  const alertHigh = p.alert_high;
  const alertLow = p.alert_low;
  const entryTime = p.entry_time ?? p.opened_at ?? p.timestamp;

  return (
    <div className={`pos-card ${isLong ? 'long-border' : 'short-border'}`}>
      <div className="pos-top">
        <div>
          <span className={`pill ${isLong ? 'pill-long' : 'pill-short'}`}>
            {p.type.toUpperCase()}
          </span>
          <span className="pill pill-active">{p.order_filled ? 'ACTIVE' : 'PENDING'}</span>
        </div>
        <span className="pos-id">{p.id}</span>
      </div>

      <RangeBar sl={sl} entry={entry} target={target} price={price} />

      <div className="pos-grid">
        <Stat label="Entry Price" value={fmt(entry)} />
        <Stat label="Last Price" value={fmt(price)} />
        <Stat label="Shares / Lots" value={`${shares.toFixed(2)} / ${num(lots).toFixed(0)}`} />

        <Stat label="Capital Used" value={num(capital).toFixed(2)} />
        <Stat label="Stop Loss" value={fmt(sl)} cls="loss" />
        <Stat label="Target" value={fmt(target)} cls="profit" />

        <Stat label="R:R Ratio" value={`1:${parseFloat(rr.toFixed(2))}`} />
        <Stat
          label="Unrealized P&L"
          value={unrealized.toFixed(4)}
          cls={unrealized >= 0 ? 'profit' : 'loss'}
        />
        <Stat label="Dist. to Target" value={fmt(Math.abs(target - price))} />

        <Stat label="Dist. to SL" value={fmt(Math.abs(price - sl))} />
        {alertHigh != null && <Stat label="Alert High" value={fmt(alertHigh)} />}
        {alertLow != null && <Stat label="Alert Low" value={fmt(alertLow)} />}
      </div>

      {entryTime && <div className="pos-time">Entry: {String(entryTime)}</div>}
    </div>
  );
}

/* ---------- SL → Target slider (shows price distances, not %) ---------- */

function RangeBar({ sl, entry, target, price }) {
  const span = target - sl; // negative for shorts; the math still works
  const pos = (v) => (span === 0 ? 0 : clamp(((v - sl) / span) * 100)); // layout only
  const entryPos = pos(entry);
  const pricePos = pos(price);

  const isLongSide = target > entry;
  const inProfit = isLongSide ? price >= entry : price <= entry;
  const fromEntry = isLongSide ? price - entry : entry - price; // + = profit direction

  return (
    <div className="sltp">
      <div className="sltp-ends">
        <span className="sltp-end sltp-end-sl">SL {fmt(sl)}</span>
        <span className="sltp-end sltp-end-tp">Target {fmt(target)}</span>
      </div>

      <div className="sltp-track">
        <div
          className={`sltp-fill ${inProfit ? 'sltp-fill-profit' : 'sltp-fill-loss'}`}
          style={{ width: `${pricePos}%` }}
        />
        <div className="sltp-entry" style={{ left: `${entryPos}%` }} />
        <div
          className={`sltp-thumb ${inProfit ? 'sltp-thumb-profit' : 'sltp-thumb-loss'}`}
          style={{ left: `${pricePos}%` }}
        >
          <span className="sltp-thumb-tip">{fmt(price)}</span>
        </div>
      </div>

      <div className="sltp-below">
        <span className="sltp-entry-label" style={{ left: `${entryPos}%` }}>
          Entry {fmt(entry)}
        </span>
      </div>

      <div className="sltp-dist">
        <span className="loss">{fmt(Math.abs(price - sl))} from SL</span>
        <span className={fromEntry >= 0 ? 'profit' : 'loss'}>
          {fromEntry >= 0 ? '+' : '−'}{fmt(Math.abs(fromEntry))} vs entry
        </span>
        <span className="profit">{fmt(Math.abs(target - price))} to Target</span>
      </div>
    </div>
  );
}

function Stat({ label, value, cls = '' }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className={`stat-value ${cls}`}>{value}</div>
    </div>
  );
}

/* ---------- Cards ---------- */

function BalanceCard({ balance }) {
  return (
    <div className="card">
      <h3>Balance</h3>
      <div className="card-row">
        <span>Current</span>
        <span>{Number(balance.current || 0).toFixed(2)} USDT</span>
      </div>
      <div className="card-row">
        <span>Total PnL</span>
        <span className={(balance.total_pnl || 0) >= 0 ? 'profit' : 'loss'}>
          {Number(balance.total_pnl || 0).toFixed(4)} USDT
        </span>
      </div>
      <div className="card-row">
        <span>Total Fees</span>
        <span>{Number(balance.total_fees || 0).toFixed(4)} USDT</span>
      </div>
    </div>
  );
}

function OrderStateCard({ orderState }) {
  return (
    <div className="card">
      <h3>Order State</h3>
      <div className="card-row">
        <span>Status</span>
        <span>{orderState.status || 'unknown'}</span>
      </div>
      <div className="card-row">
        <span>Last Trade</span>
        <span>
          {orderState.last_trade_time
            ? new Date(orderState.last_trade_time).toLocaleString()
            : '—'}
        </span>
      </div>
    </div>
  );
}

export default App;
