import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface AssizeAuthConfig {
  issuer?: string;
  apiUrl?: string;
  apiKey?: string;
  updatedAt: string;
}

export function getAuthConfigPath(): string {
  return process.env['ASSIZE_CONFIG_PATH'] ?? path.join(os.homedir(), '.assize', 'config.json');
}

export function loadAuthConfig(): AssizeAuthConfig | null {
  const filePath = getAuthConfigPath();
  if (!fs.existsSync(filePath)) {
    return null;
  }
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as AssizeAuthConfig;
}

export function saveAuthConfig(config: Omit<AssizeAuthConfig, 'updatedAt'>): AssizeAuthConfig {
  const filePath = getAuthConfigPath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const record: AssizeAuthConfig = {
    ...config,
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(filePath, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  return record;
}
