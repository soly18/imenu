import axios from 'axios';
import { registerPlugin } from '@capacitor/core';
import { useAuthStore } from '@/store/authStore';

/* ---------- Server address (needed by the installed Android app) ---------- */
const SERVER_KEY = 'imenu.server';
const DEVICE_KEY = 'imenu.deviceId';
export const NOTICE_KEY = 'imenu.notice';

export function getServerUrl(): string {
  try { return localStorage.getItem(SERVER_KEY) || (import.meta.env.VITE_API_URL as string) || ''; } catch { return ''; }
}
export function setServerUrl(url: string) {
  try { url ? localStorage.setItem(SERVER_KEY, url) : localStorage.removeItem(SERVER_KEY); } catch { /* ignore */ }
}
/** Which business of this server signs in here (several businesses can share one server). 1 = the first one. */
export function getBranch(): number {
  try { return Number(localStorage.getItem('imenu.branch')) || 1; } catch { return 1; }
}
export function setBranch(n: number) {
  try { n > 1 ? localStorage.setItem('imenu.branch', String(n)) : localStorage.removeItem('imenu.branch'); } catch { /* ignore */ }
}
/** Base for API calls: `<server>/api`, or just `/api` when served by the same host. */
export function apiBase(): string {
  const s = getServerUrl().replace(/\/+$/, '').replace(/\/api$/, '');
  return `${s}/api`;
}

/** Pictures are served by the backend (/uploads/...): prefix the server address when the app is not served by it (APK, desktop). */
export function mediaUrl(path: string): string {
  if (/^https?:|^data:/i.test(path)) return path;
  return getServerUrl().replace(/\/+$/, '').replace(/\/api$/, '') + path;
}

/* ---------- Device identity ---------- */
export function getDeviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = (crypto as any).randomUUID?.() ??
        'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
          const r = (Math.random() * 16) | 0;
          return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
        });
      localStorage.setItem(DEVICE_KEY, id!);
    }
    return id!;
  } catch { return 'unknown-device'; }
}
/* Hardware identity (installed Android app): the same physical terminal must stay the same device after a reinstall / clear-data. */
const HW_KEY = 'imenu.hw';
const PREV_KEY = 'imenu.prevDeviceId';
export interface HwInfo { serial?: string; androidId?: string; model?: string; brand?: string }
export function getHw(): HwInfo { try { return JSON.parse(localStorage.getItem(HW_KEY) || '{}'); } catch { return {}; } }
/** the id the app used before it learned the hardware serial; sent once so the server can carry the old record over */
export function getPrevDeviceId(): string { try { return localStorage.getItem(PREV_KEY) || ''; } catch { return ''; } }
const junkSerial = (v?: string | null) => !v || v.trim().length < 4 || /^(unknown|n\/a|none|null|undefined|0123456789abcdef|1234567890|(.)\2*)$/i.test(v.trim());
const DeviceSerial = registerPlugin<{ get(): Promise<{ serial?: string | null }> }>('DeviceSerial');

/** Call once before the app starts: reads serial / Android ID on the device and makes them the device identity. */
export async function initDeviceIdentity(): Promise<void> {
  const cap = (window as any).Capacitor;
  if (!cap?.isNativePlatform?.()) return;
  try {
    const { Device } = await import('@capacitor/device');
    const [id, info] = await Promise.all([Device.getId(), Device.getInfo()]);
    let serial: string | undefined;
    try { const r = await DeviceSerial.get(); if (!junkSerial(r?.serial)) serial = String(r.serial).trim().slice(0, 60); } catch { /* plugin missing / not allowed: the Android ID is used */ }
    const hw: HwInfo = { serial, androidId: id.identifier, model: info.model, brand: info.manufacturer };
    localStorage.setItem(HW_KEY, JSON.stringify(hw));
    const stable = ('hw-' + (serial || id.identifier)).replace(/[^\w-]/g, '').slice(0, 64);
    const current = localStorage.getItem(DEVICE_KEY);
    if (stable.length >= 8 && current !== stable) {
      if (current && !current.startsWith('hw-')) localStorage.setItem(PREV_KEY, current);
      localStorage.setItem(DEVICE_KEY, stable);
    }
  } catch { /* plain browser */ }
}

export function platform(): string {
  const ua = navigator.userAgent;
  if ((window as any).Capacitor) return 'android-app';
  if (/android/i.test(ua)) return 'android-web';
  if (/iphone|ipad/i.test(ua)) return 'ios-web';
  return 'web';
}

const api = axios.create({ headers: { 'Content-Type': 'application/json' } });

api.interceptors.request.use((config) => {
  config.baseURL = apiBase();
  config.headers['X-Device-Id'] = getDeviceId();
  const hw = getHw(); const prev = getPrevDeviceId();
  if (hw.serial) config.headers['X-Device-Serial'] = hw.serial;
  if (hw.androidId) config.headers['X-Device-Android-Id'] = hw.androidId;
  if (hw.model || hw.brand) config.headers['X-Device-Model'] = encodeURIComponent([hw.brand, hw.model].filter(Boolean).join(' ')).slice(0, 100);
  if (prev) config.headers['X-Device-Prev-Id'] = prev;
  const token = useAuthStore.getState().accessToken;
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

/** Sign out and tell the login page why. */
export function signOutWithNotice(code: string) {
  try { sessionStorage.setItem(NOTICE_KEY, code); } catch { /* ignore */ }
  useAuthStore.getState().logout();
}

let isRefreshing = false;
let failedQueue: { resolve: (v: any) => void; reject: (e: any) => void }[] = [];

api.interceptors.response.use(
  (res) => res,
  async (error) => {
    const original = error.config;
    const status = error.response?.status;
    const code = error.response?.data?.code;
    const isLogin = original?.url?.includes('/auth/login');

    if (!isLogin && (code === 'USER_DISABLED' || code === 'DEVICE_BLOCKED' || code === 'DEVICE_PENDING')) {
      signOutWithNotice(code);
      return Promise.reject(error);
    }

    if (status === 401 && !isLogin && original && !original._retry) {
      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        }).then((token) => {
          original.headers.Authorization = `Bearer ${token}`;
          return api(original);
        });
      }
      original._retry = true;
      isRefreshing = true;
      try {
        const refreshToken = useAuthStore.getState().refreshToken;
        const { data } = await axios.post(`${apiBase()}/auth/refresh`, { refreshToken },
          { headers: { 'X-Device-Id': getDeviceId() } });
        useAuthStore.getState().setTokens(data.accessToken, refreshToken);
        failedQueue.forEach((p) => p.resolve(data.accessToken));
        failedQueue = [];
        original.headers.Authorization = `Bearer ${data.accessToken}`;
        return api(original);
      } catch (err) {
        failedQueue.forEach((p) => p.reject(err));
        failedQueue = [];
        useAuthStore.getState().logout();
        return Promise.reject(err);
      } finally {
        isRefreshing = false;
      }
    }
    return Promise.reject(error);
  }
);

export default api;
