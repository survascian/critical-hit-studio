'use strict';
// Zero-dependency Discord Rich Presence local IPC client (Windows named pipes & Unix sockets).
// Talks directly to the user's running Discord desktop client — never requires a bot or user token.
const net = require('net');
const crypto = require('crypto');
const path = require('path');

const OP_HANDSHAKE = 0;
const OP_FRAME = 1;
const OP_CLOSE = 2;
const OP_PING = 3;
const OP_PONG = 4;
const DEFAULT_DISCORD_CLIENT_ID = '1577812872191287379';

function ipcPath(i) {
  if (process.platform === 'win32') return `\\\\?\\pipe\\discord-ipc-${i}`;
  const dir = process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || process.env.TMP || process.env.TEMP || '/tmp';
  return path.join(dir, `discord-ipc-${i}`);
}

function encodeFrame(op, obj) {
  const payload = Buffer.from(JSON.stringify(obj), 'utf8');
  const header = Buffer.alloc(8);
  header.writeInt32LE(op, 0);
  header.writeInt32LE(payload.length, 4);
  return Buffer.concat([header, payload]);
}

class DiscordRpc {
  constructor() {
    this.clientId = '';
    this.enabled = false;
    this.showGame = true;
    this.sock = null;
    this.connected = false;
    this.connecting = false;
    this.startTs = Math.floor(Date.now() / 1000);
    this.lastActivity = { details: 'Working in Critical Hit Studio', state: 'Planning upcoming videos' };
    this.lastError = '';
    this.buf = Buffer.alloc(0);
    this.retryTimer = null;
  }

  configure({ enabled, clientId, showGame }) {
    const nextId = String(clientId || '').trim() || DEFAULT_DISCORD_CLIENT_ID;
    const nextOn = !!enabled && /^\d{15,25}$/.test(nextId);
    const idChanged = nextId !== this.clientId;
    this.clientId = nextId;
    this.showGame = showGame !== false;

    if (!nextOn) {
      this.enabled = false;
      this.lastError = enabled && !/^\d{15,25}$/.test(nextId) ? 'Custom Client ID should be a numeric Application ID.' : '';
      this.disconnect();
      return;
    }
    this.enabled = true;
    this.lastError = '';
    if (idChanged) this.disconnect();
    if (!this.connected && !this.connecting) this.connect();
    else if (this.connected) this.sendActivity();
  }

  setPresence({ details, state, gameName, largeImage }) {
    const img = typeof largeImage === 'string' && /^https:\/\//i.test(largeImage.trim()) && largeImage.trim().length <= 256 ? largeImage.trim() : '';
    this.lastActivity = {
      details: String(details || 'Working in Critical Hit Studio').slice(0, 120),
      state: String(state || 'Critical Hit Studio').slice(0, 120),
      gameName: gameName ? String(gameName).slice(0, 80) : '',
      largeImage: img
    };
    if (!this.enabled) return;
    if (this.connected) this.sendActivity();
    else if (!this.connecting) this.connect();
  }

  status() {
    return {
      enabled: this.enabled,
      configured: /^\d{15,25}$/.test(this.clientId),
      connected: this.connected,
      showGame: this.showGame,
      lastError: this.lastError
    };
  }

  connect() {
    if (!this.enabled || this.connecting || this.connected) return;
    this.connecting = true;
    clearTimeout(this.retryTimer);
    this._tryPipe(0);
  }

  _tryPipe(idx) {
    if (!this.enabled) { this.connecting = false; return; }
    if (idx > 9) {
      this.connecting = false;
      this.connected = false;
      this.lastError = 'Discord desktop app not detected. Open Discord to connect.';
      this.retryTimer = setTimeout(() => { if (this.enabled && !this.connected) this.connect(); }, 20000);
      if (this.retryTimer.unref) this.retryTimer.unref();
      return;
    }
    const s = net.createConnection(ipcPath(idx));
    let settled = false;
    s.once('connect', () => {
      settled = true;
      this.sock = s;
      this.buf = Buffer.alloc(0);
      s.on('data', (chunk) => this._onData(chunk));
      s.on('close', () => {
        if (this.sock === s) {
          this.sock = null;
          this.connected = false;
          this.connecting = false;
          if (this.enabled) {
            this.retryTimer = setTimeout(() => { if (this.enabled && !this.connected) this.connect(); }, 15000);
            if (this.retryTimer.unref) this.retryTimer.unref();
          }
        }
      });
      s.on('error', () => { /* handled by close */ });
      try {
        s.write(encodeFrame(OP_HANDSHAKE, { v: 1, client_id: this.clientId }));
      } catch (e) {
        this.disconnect();
      }
    });
    s.once('error', () => {
      if (settled) return;
      settled = true;
      try { s.destroy(); } catch (e) {}
      this._tryPipe(idx + 1);
    });
  }

  _onData(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    while (this.buf.length >= 8) {
      const op = this.buf.readInt32LE(0);
      const len = this.buf.readInt32LE(4);
      if (len < 0 || len > 1024 * 1024) { this.disconnect(); return; }
      if (this.buf.length < 8 + len) return;
      const body = this.buf.subarray(8, 8 + len).toString('utf8');
      this.buf = this.buf.subarray(8 + len);
      let msg = null;
      try { msg = JSON.parse(body); } catch (e) {}
      if (op === OP_PING && this.sock) {
        try { this.sock.write(encodeFrame(OP_PONG, msg || {})); } catch (e) {}
      } else if (op === OP_CLOSE) {
        this.lastError = (msg && msg.message) || 'Discord closed the connection (check Client ID).';
        this.disconnect();
      } else if (op === OP_FRAME && msg) {
        if (msg.evt === 'READY') {
          this.connecting = false;
          this.connected = true;
          this.lastError = '';
          this.startTs = Math.floor(Date.now() / 1000);
          this.sendActivity();
        } else if (msg.evt === 'ERROR') {
          this.lastError = (msg.data && msg.data.message) || 'Discord RPC error';
        }
      }
    }
  }

  sendActivity() {
    if (!this.sock || !this.connected || !this.enabled) return;
    const act = this.lastActivity || {};
    const details = this.showGame ? (act.details || 'Working in Critical Hit Studio') : 'Working in Critical Hit Studio';
    const state = this.showGame ? (act.state || 'Critical Hit Studio') : 'Planning upcoming videos';
    const hasGameArt = this.showGame && !!act.largeImage;
    const assets = hasGameArt
      ? {
          large_image: act.largeImage,
          large_text: act.gameName || 'Critical Hit Studio',
          small_image: 'chs_logo',
          small_text: 'Critical Hit Studio'
        }
      : {
          large_image: 'chs_logo',
          large_text: 'Critical Hit Studio'
        };
    const payload = {
      cmd: 'SET_ACTIVITY',
      args: {
        pid: process.pid,
        activity: {
          details,
          state,
          timestamps: { start: this.startTs },
          assets
        }
      },
      nonce: crypto.randomUUID()
    };
    try { this.sock.write(encodeFrame(OP_FRAME, payload)); } catch (e) {}
  }

  disconnect() {
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (this.sock) {
      try {
        if (this.connected) {
          this.sock.write(encodeFrame(OP_FRAME, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity: null }, nonce: crypto.randomUUID() }));
        }
        this.sock.end();
        this.sock.destroy();
      } catch (e) {}
      this.sock = null;
    }
    this.connected = false;
    this.connecting = false;
  }
}

module.exports = { DiscordRpc, DEFAULT_DISCORD_CLIENT_ID };
