import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Response } from 'express';
import type { ArrivalAlertRule } from '../../shared/types.js';
import { transitDataService } from './transitDataService.js';

const IS_VERCEL = Boolean(process.env.VERCEL);
const STORE_PATH = IS_VERCEL
  ? path.join(os.tmpdir(), 'hk-live-transit-cache', 'alerts-store.json')
  : path.resolve(process.cwd(), '.cache', 'alerts-store.json');

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

interface PersistedAlertStore {
  tokens: string[];
  rules: ArrivalAlertRule[];
}

export interface AlertEventPayload {
  id: string;
  ruleId: string;
  title: string;
  body: string;
  route: string;
  stopName: string;
  minutes: number;
  triggeredAt: string;
  fcmSent: boolean;
}

function base64Url(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

class FcmAlertService {
  private tokens = new Set<string>();
  private rules: ArrivalAlertRule[] = [];
  private sseClients = new Set<Response>();
  private serviceAccount: ServiceAccount | null = null;
  private accessTokenCache: { token: string; expiresAt: number } | null = null;
  private monitorTimer: NodeJS.Timeout | null = null;
  private recentEvents: AlertEventPayload[] = [];

  constructor() {
    this.loadServiceAccount();
    this.loadStore();
    if (!IS_VERCEL) {
      this.startMonitor();
    }
  }

  private loadServiceAccount() {
    try {
      const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
      const filePath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH?.trim();
      if (rawJson) {
        this.serviceAccount = JSON.parse(rawJson) as ServiceAccount;
      } else if (filePath && fs.existsSync(filePath)) {
        this.serviceAccount = JSON.parse(fs.readFileSync(filePath, 'utf8')) as ServiceAccount;
      }
      if (this.serviceAccount?.project_id) {
        console.log(`[FCM] Service Account loaded for project: ${this.serviceAccount.project_id}`);
      }
    } catch (err) {
      console.warn('[FCM] Invalid Firebase Service Account config:', (err as Error).message);
    }
  }

  private loadStore() {
    try {
      if (fs.existsSync(STORE_PATH)) {
        const data = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8')) as PersistedAlertStore;
        this.tokens = new Set(data.tokens ?? []);
        this.rules = data.rules ?? [];
      }
    } catch {
      // ignore
    }
  }

  private saveStore() {
    try {
      fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
      const payload: PersistedAlertStore = {
        tokens: Array.from(this.tokens),
        rules: this.rules,
      };
      fs.writeFileSync(STORE_PATH, JSON.stringify(payload, null, 2), 'utf8');
    } catch {
      // ignore
    }
  }

  public getStatus() {
    return {
      fcmServerConfigured: Boolean(this.serviceAccount?.project_id),
      fcmProjectId: this.serviceAccount?.project_id ?? null,
      registeredTokens: this.tokens.size,
      activeAlerts: this.rules.filter((r) => r.enabled).length,
      totalAlerts: this.rules.length,
      recentEvents: this.recentEvents.slice(0, 10),
    };
  }

  public registerToken(token: string) {
    if (!token || token.length < 16) {
      throw new Error('Invalid FCM registration token');
    }
    this.tokens.add(token);
    this.saveStore();
    return { ok: true, registeredTokens: this.tokens.size };
  }

  public listRules(): ArrivalAlertRule[] {
    return this.rules;
  }

  public addRule(input: Omit<ArrivalAlertRule, 'id' | 'createdAt'>): ArrivalAlertRule {
    const rule: ArrivalAlertRule = {
      ...input,
      id: `alert_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      createdAt: new Date().toISOString(),
    };
    if (input.fcmToken) {
      this.tokens.add(input.fcmToken);
    }
    this.rules.unshift(rule);
    this.saveStore();
    return rule;
  }

  public updateRule(id: string, patch: Partial<ArrivalAlertRule>): ArrivalAlertRule | null {
    const idx = this.rules.findIndex((r) => r.id === id);
    if (idx === -1) return null;
    this.rules[idx] = { ...this.rules[idx], ...patch };
    this.saveStore();
    return this.rules[idx];
  }

  public deleteRule(id: string): boolean {
    const before = this.rules.length;
    this.rules = this.rules.filter((r) => r.id !== id);
    if (this.rules.length !== before) {
      this.saveStore();
      return true;
    }
    return false;
  }

  public attachSseClient(res: Response) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(`data: ${JSON.stringify({ type: 'connected', ts: new Date().toISOString() })}\n\n`);
    this.sseClients.add(res);
    res.on('close', () => {
      this.sseClients.delete(res);
    });
  }

  private broadcastSse(payload: AlertEventPayload) {
    const msg = `event: arrival-alert\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of this.sseClients) {
      try {
        client.write(msg);
      } catch {
        this.sseClients.delete(client);
      }
    }
  }

  private async getGoogleAccessToken(): Promise<string> {
    if (!this.serviceAccount) {
      throw new Error('Firebase Service Account not configured on server');
    }
    if (this.accessTokenCache && Date.now() < this.accessTokenCache.expiresAt - 60000) {
      return this.accessTokenCache.token;
    }

    const now = Math.floor(Date.now() / 1000);
    const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claim = base64Url(
      JSON.stringify({
        iss: this.serviceAccount.client_email,
        scope: 'https://www.googleapis.com/auth/firebase.messaging',
        aud: 'https://oauth2.googleapis.com/token',
        iat: now,
        exp: now + 3600,
      }),
    );

    const sign = crypto.createSign('RSA-SHA256');
    sign.update(`${header}.${claim}`);
    sign.end();
    const signature = base64Url(sign.sign(this.serviceAccount.private_key));
    const jwt = `${header}.${claim}.${signature}`;

    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: jwt,
      }),
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`OAuth2 token exchange failed (${res.status}): ${txt}`);
    }
    const json = (await res.json()) as { access_token: string; expires_in: number };
    this.accessTokenCache = {
      token: json.access_token,
      expiresAt: Date.now() + (json.expires_in || 3600) * 1000,
    };
    return json.access_token;
  }

  public async sendFcmPush(
    targetToken: string,
    title: string,
    body: string,
    data?: Record<string, string>,
  ): Promise<{ sent: boolean; messageId?: string; reason?: string }> {
    if (!this.serviceAccount) {
      return {
        sent: false,
        reason: 'FIREBASE_SERVICE_ACCOUNT_JSON / PATH not set; delivered via PWA SSE + Service Worker instead.',
      };
    }

    const accessToken = await this.getGoogleAccessToken();
    const url = `https://fcm.googleapis.com/v1/projects/${this.serviceAccount.project_id}/messages:send`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: {
          token: targetToken,
          notification: { title, body },
          webpush: {
            notification: {
              icon: '/icons/icon-192.png',
              badge: '/icons/icon-192.png',
              vibrate: [180, 90, 180],
              requireInteraction: true,
            },
            fcm_options: {
              link: data?.url || '/',
            },
          },
          data: data ?? {},
        },
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      return { sent: false, reason: `FCM HTTP ${res.status}: ${errText}` };
    }
    const json = (await res.json()) as { name?: string };
    return { sent: true, messageId: json.name };
  }

  public async sendTestPush(params: { token?: string; title?: string; body?: string }) {
    const title = params.title || 'HK Live Transit · 到站提醒測試';
    const body = params.body || '九巴 1A 往尖沙咀碼頭 預計 3 分鐘後到達旺角站 (FCM + PWA 推送正常)';
    const event: AlertEventPayload = {
      id: `evt_${Date.now()}`,
      ruleId: 'test',
      title,
      body,
      route: '1A',
      stopName: '旺角',
      minutes: 3,
      triggeredAt: new Date().toISOString(),
      fcmSent: false,
    };

    let fcmResult: { sent: boolean; messageId?: string; reason?: string } = {
      sent: false,
      reason: 'No FCM token provided; sent via PWA live channel.',
    };

    const token = params.token || Array.from(this.tokens)[0];
    if (token) {
      try {
        fcmResult = await this.sendFcmPush(token, title, body, { url: '/?tab=alerts' });
        event.fcmSent = fcmResult.sent;
      } catch (err) {
        fcmResult = { sent: false, reason: (err as Error).message };
      }
    }

    this.recentEvents.unshift(event);
    this.recentEvents = this.recentEvents.slice(0, 20);
    this.broadcastSse(event);

    return { ok: true, event, fcmResult };
  }

  private startMonitor() {
    if (this.monitorTimer) return;
    this.monitorTimer = setInterval(() => {
      void this.checkAllRules();
    }, 30000);
  }

  private async checkAllRules() {
    const active = this.rules.filter((r) => r.enabled);
    if (active.length === 0) return;

    for (const rule of active) {
      try {
        // Cooldown: don't re-notify within 4 minutes for the same rule
        if (rule.lastTriggeredAt && Date.now() - Date.parse(rule.lastTriggeredAt) < 4 * 60 * 1000) {
          continue;
        }
        const etaRes = await transitDataService.getEta({
          mode: rule.mode,
          stopId: rule.stopId,
          route: rule.route,
          bound: rule.bound,
          serviceType: rule.serviceType,
          routeId: rule.routeId,
          lineCode: rule.lineCode,
        });

        const nextMins = etaRes.etas
          .map((e) => e.minutes)
          .filter((m): m is number => m !== null)
          .sort((a, b) => a - b)[0];

        rule.lastCheckedMinutes = nextMins ?? null;

        if (nextMins !== undefined && nextMins <= rule.thresholdMinutes) {
          const title = `${rule.mode} ${rule.route} 即將到站 (${nextMins <= 0 ? '即將抵達' : `${nextMins} 分鐘`})`;
          const body = `車站：${rule.stopNameTc} · 往 ${rule.destTc}`;
          let fcmSent = false;
          const targetToken = rule.fcmToken || Array.from(this.tokens)[0];
          if (targetToken && this.serviceAccount) {
            const pushRes = await this.sendFcmPush(targetToken, title, body, {
              route: rule.route,
              stopId: rule.stopId,
              mode: rule.mode,
            });
            fcmSent = pushRes.sent;
          }

          rule.lastTriggeredAt = new Date().toISOString();
          this.saveStore();

          const event: AlertEventPayload = {
            id: `evt_${Date.now()}`,
            ruleId: rule.id,
            title,
            body,
            route: rule.route,
            stopName: rule.stopNameTc,
            minutes: nextMins,
            triggeredAt: rule.lastTriggeredAt,
            fcmSent,
          };
          this.recentEvents.unshift(event);
          this.recentEvents = this.recentEvents.slice(0, 20);
          this.broadcastSse(event);
        }
      } catch {
        // Skip transient upstream ETA errors
      }
    }
  }
}

export const fcmAlertService = new FcmAlertService();
