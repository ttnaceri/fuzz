import { config } from '../config/config.js';
import { api } from './api.js';

const INITIAL_RECONNECT_DELAY_MS = 1000;
const MAX_RECONNECT_DELAY_MS = 30_000;
const HEARTBEAT_INTERVAL_MS = 25_000;
const HEARTBEAT_TIMEOUT_MS = 55_000;

class RealtimeClient {
  constructor() {
    this.userId = null;
    this.socket = null;
    this.connectPromise = null;
    this.reconnectTimer = null;
    this.heartbeatTimer = null;
    this.reconnectAttempts = 0;
    this.lastPongAt = 0;
    this.running = false;
    this.status = 'disconnected';
    this.listeners = new Map();
    this.statusListeners = new Set();
    this.hasConnectedBefore = false;
    this.handleOnline = () => this.connect();
    this.handleOffline = () => {
      this.clearReconnectTimer();
      this.closeSocket('Network unavailable');
    };
    this.handleFocus = () => this.connect();
    this.handleVisibility = () => {
      if (document.visibilityState === 'visible') this.connect();
      else this.closeSocket('Application inactive');
    };
    this.handlePageHide = () => {
      this.clearReconnectTimer();
      this.closeSocket('Application closing');
    };
    this.handlePageShow = () => this.connect();
  }

  start(userId) {
    const nextUserId = String(userId || '');
    if (!nextUserId) return;
    if (this.userId === nextUserId && this.running) {
      this.connect();
      return;
    }

    this.stop();
    this.userId = nextUserId;
    this.running = true;
    window.addEventListener('online', this.handleOnline);
    window.addEventListener('offline', this.handleOffline);
    window.addEventListener('focus', this.handleFocus);
    document.addEventListener('visibilitychange', this.handleVisibility);
    window.addEventListener('pagehide', this.handlePageHide);
    window.addEventListener('pageshow', this.handlePageShow);
    this.connect();
  }

  stop(userId) {
    if (userId && this.userId !== String(userId)) return;
    this.running = false;
    this.connectPromise = null;
    window.removeEventListener('online', this.handleOnline);
    window.removeEventListener('offline', this.handleOffline);
    window.removeEventListener('focus', this.handleFocus);
    document.removeEventListener('visibilitychange', this.handleVisibility);
    window.removeEventListener('pagehide', this.handlePageHide);
    window.removeEventListener('pageshow', this.handlePageShow);
    this.clearReconnectTimer();
    this.closeSocket('Session ended');
    this.userId = null;
    this.reconnectAttempts = 0;
    this.setStatus('disconnected');
  }

  subscribe(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(listener);
    return () => {
      const callbacks = this.listeners.get(type);
      callbacks?.delete(listener);
      if (callbacks?.size === 0) this.listeners.delete(type);
    };
  }

  subscribeStatus(listener) {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  subscribeWithFallback(eventTypes, listener, intervalMs = 60_000) {
    const unsubscribeEvents = [...new Set(eventTypes)]
      .filter((type) => type !== 'connection.restored')
      .map((type) => this.subscribe(type, listener));
    const unsubscribeReconnect = this.subscribe('connection.restored', listener);
    let fallbackTimer = null;

    const stopFallback = () => {
      if (fallbackTimer !== null) clearInterval(fallbackTimer);
      fallbackTimer = null;
    };
    const syncFallback = (status) => {
      if (status === 'connected') {
        stopFallback();
        return;
      }
      if (fallbackTimer !== null) return;
      fallbackTimer = setInterval(() => {
        if (!this.isConnected() && navigator.onLine && document.visibilityState === 'visible') {
          listener();
        }
      }, intervalMs);
    };

    const unsubscribeStatus = this.subscribeStatus(syncFallback);
    syncFallback(this.status);
    return () => {
      stopFallback();
      unsubscribeEvents.forEach((unsubscribe) => unsubscribe());
      unsubscribeReconnect();
      unsubscribeStatus();
    };
  }

  isConnected() {
    return this.socket?.readyState === WebSocket.OPEN;
  }

  async connect() {
    if (
      !this.running ||
      !this.userId ||
      !navigator.onLine ||
      document.visibilityState !== 'visible' ||
      this.socket ||
      this.connectPromise
    ) return;

    this.clearReconnectTimer();
    const pendingConnection = this.openSocket();
    this.connectPromise = pendingConnection;
    try {
      await pendingConnection;
    } catch (error) {
      this.setStatus('disconnected');
      console.warn('[realtime] Connection attempt failed:', error?.message || error);
      this.scheduleReconnect();
    } finally {
      if (this.connectPromise === pendingConnection) this.connectPromise = null;
    }
  }

  async openSocket() {
    this.setStatus('connecting');
    const userId = this.userId;
    const result = await api.post('/api/realtime/ticket', {});
    if (!this.running || this.userId !== userId) return;
    if (typeof result?.ticket !== 'string' || !result.ticket) {
      throw new Error('Realtime connection ticket response was invalid.');
    }

    const url = new URL(config.apiBaseUrl);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/api/realtime/connect`;
    url.search = '';
    url.searchParams.set('ticket', result.ticket);

    const socket = new WebSocket(url.toString());
    this.socket = socket;
    socket.addEventListener('open', () => {
      if (this.socket !== socket) return;
      this.reconnectAttempts = 0;
      this.lastPongAt = Date.now();
      this.setStatus('connected');
      this.startHeartbeat(socket);
      if (this.hasConnectedBefore) this.dispatch('connection.restored');
      this.hasConnectedBefore = true;
      console.info('[realtime] Connected.');
    });
    socket.addEventListener('message', (message) => this.handleMessage(socket, message.data));
    socket.addEventListener('error', () => {
      if (this.socket === socket) console.warn('[realtime] Connection error.');
    });
    socket.addEventListener('close', (event) => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.stopHeartbeat();
      this.setStatus('disconnected');
      console.info('[realtime] Connection closed:', event.code);
      this.scheduleReconnect();
    });
  }

  handleMessage(socket, rawMessage) {
    if (this.socket !== socket || typeof rawMessage !== 'string') return;
    if (rawMessage.length > 1024) {
      socket.close(1009, 'Invalid message size');
      return;
    }

    let message;
    try {
      message = JSON.parse(rawMessage);
    } catch (error) {
      console.warn('[realtime] Received an invalid message:', error?.message || error);
      socket.close(1008, 'Invalid message');
      return;
    }
    if (message?.type === 'pong') {
      this.lastPongAt = Date.now();
      return;
    }
    if (message?.type === 'connected') return;

    this.dispatch(message?.type);
  }

  dispatch(type) {
    const callbacks = this.listeners.get(type);
    if (!callbacks) return;
    for (const listener of [...callbacks]) {
      try {
        listener();
      } catch (error) {
        console.error('[realtime] Event listener failed:', error?.message || error);
      }
    }
  }

  startHeartbeat(socket) {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.socket !== socket || socket.readyState !== WebSocket.OPEN) return;
      if (Date.now() - this.lastPongAt > HEARTBEAT_TIMEOUT_MS) {
        socket.close(4000, 'Heartbeat timeout');
        return;
      }
      socket.send(JSON.stringify({ type: 'ping' }));
    }, HEARTBEAT_INTERVAL_MS);
  }

  stopHeartbeat() {
    if (this.heartbeatTimer !== null) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  scheduleReconnect() {
    if (
      !this.running ||
      !navigator.onLine ||
      document.visibilityState !== 'visible' ||
      this.reconnectTimer !== null
    ) return;

    this.reconnectAttempts += 1;
    const delay = Math.min(
      INITIAL_RECONNECT_DELAY_MS * (2 ** Math.min(this.reconnectAttempts - 1, 15)),
      MAX_RECONNECT_DELAY_MS,
    );
    const jitteredDelay = Math.round(delay * (0.8 + Math.random() * 0.4));
    console.info(`[realtime] Reconnect attempt ${this.reconnectAttempts} scheduled.`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, jitteredDelay);
  }

  closeSocket(reason) {
    this.stopHeartbeat();
    const socket = this.socket;
    this.socket = null;
    if (socket && socket.readyState < WebSocket.CLOSING) socket.close(1000, reason);
    this.setStatus('disconnected');
  }

  clearReconnectTimer() {
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  setStatus(status) {
    if (this.status === status) return;
    this.status = status;
    for (const listener of [...this.statusListeners]) listener(status);
  }
}

export const realtimeClient = new RealtimeClient();
