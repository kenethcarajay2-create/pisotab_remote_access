import { createHash, createHmac, timingSafeEqual, randomBytes } from 'node:crypto';
export const sha = x => createHash('sha256').update(x).digest('hex');
export const secret = () => randomBytes(32).toString('hex');
export const same = (a,b) => typeof a === 'string' && typeof b === 'string' && timingSafeEqual(Buffer.from(sha(a)),Buffer.from(sha(b)));
export const uuid = x => typeof x === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x);
export const validSeconds = x => Number.isSafeInteger(x) && x >= 60 && x <= 86400 && x % 60 === 0;
export const validToken = x => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x);
export const validPairCode = x => typeof x === 'string' && /^[a-f0-9]{32}$/.test(x);
export const COMMAND_TTL_MS = 10 * 60 * 1000;
export const PAIR_TTL_MS = 10 * 60 * 1000;
export function signSession(key, now = Date.now()) {
  const data = `${now + 8*60*60*1000}.${randomBytes(16).toString('hex')}`;
  return `${data}.${createHmac('sha256',key).update(data).digest('hex')}`;
}
export function verifySession(token,key,now=Date.now()) {
  if(typeof token !== 'string' || token.length > 160) return false;
  const [exp, nonce, sig,...rest] = token.split('.');
  if(rest.length || !/^\d{13}$/.test(exp || '') || !/^[a-f0-9]{32}$/.test(nonce || '') || !validToken(sig)) return false;
  return Number(exp)>now && same(sig,createHmac('sha256',key).update(`${exp}.${nonce}`).digest('hex'));
}
export function commandState(row,now=Date.now()) {
  if(row.state !== 'pending') return row.state;
  if(row.expiresAt.getTime() <= now) return row.deliveredAt ? 'expired_unconfirmed' : 'expired';
  return row.deliveredAt ? 'delivered_unconfirmed' : 'queued';
}
