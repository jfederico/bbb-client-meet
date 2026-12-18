/**
 * The BBB API calls the end-to-end tests need: create, join, end and getMeetingInfo, signed with
 * the server's shared secret. The secret comes from BBB_SECRET or ~/.bbb-conformance.env (as the
 * contract's conformance suite reads it) and is never printed.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';

function envFile(): Record<string, string> {
  const path = `${os.homedir()}/.bbb-conformance.env`;
  if (!fs.existsSync(path)) return {};
  return Object.fromEntries(
    fs
      .readFileSync(path, 'utf8')
      .split('\n')
      .map((l) => l.match(/^\s*(?:export\s+)?([A-Z_]+)\s*=\s*(.*?)\s*$/))
      .filter((m): m is RegExpMatchArray => m !== null)
      .map((m) => [m[1]!, m[2]!.replace(/^['"]|['"]$/g, '')]),
  );
}

const fileEnv = envFile();
const secret = process.env.BBB_SECRET ?? fileEnv.BBB_SECRET;

/** The BBB server's own origin, from BBB_URL (with or without /bigbluebutton/api). */
export const bbbOrigin = (process.env.BBB_URL ?? fileEnv.BBB_URL ?? '').replace(/\/+$/, '').replace(/\/bigbluebutton(\/api)?$/, '');

/** One place to send API calls: the server itself, or the adapter in front of it. */
export class Api {
  constructor(readonly origin: string) {
    if (!secret) throw new Error('BBB_SECRET is not set (env or ~/.bbb-conformance.env)');
  }

  url(call: string, params: Record<string, string>): string {
    const q = new URLSearchParams(params).toString();
    const checksum = crypto.createHash('sha256').update(call + q + secret).digest('hex');
    return `${this.origin}/bigbluebutton/api/${call}?${q}&checksum=${checksum}`;
  }

  private async xml(call: string, params: Record<string, string>) {
    const text = await (await fetch(this.url(call, params))).text();
    const tag = (t: string) => text.match(new RegExp(`<${t}>([^<]*)</${t}>`))?.[1];
    return { returncode: tag('returncode'), messageKey: tag('messageKey'), running: tag('running'), tag };
  }

  async create(meetingID: string, extra: Record<string, string> = {}) {
    const r = await this.xml('create', { meetingID, name: `Meet e2e ${meetingID}`, record: 'false', ...extra });
    if (r.returncode !== 'SUCCESS') throw new Error(`create ${meetingID}: ${r.messageKey ?? 'failed'}`);
    return r;
  }

  join(meetingID: string, fullName: string, role: 'MODERATOR' | 'VIEWER', client?: string) {
    return this.url('join', { meetingID, fullName, role, ...(client ? { client } : {}) });
  }

  end(meetingID: string) {
    return this.xml('end', { meetingID });
  }

  info(meetingID: string) {
    return this.xml('getMeetingInfo', { meetingID });
  }
}

/** A meeting id no earlier run has used. */
export const meetingId = (what: string) => `meet-e2e-${what}-${Date.now().toString(36)}`;
