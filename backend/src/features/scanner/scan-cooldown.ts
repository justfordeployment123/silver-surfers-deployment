import mongoose from 'mongoose';

export function guardKey(url: string) {
  return 'quick:' + new URL(url).hostname.toLowerCase();
}

export function cooldownSeconds(code: string, seconds: number) {
  if (code === 'RATE_LIMITED') return Math.max(300, Math.ceil(seconds || 0));
  if (code === 'PROXY_AUTH_FAILED' || code === 'PROXY_CONNECT_FAILED') return 300;
  return 0;
}

export async function recordCooldown(url: string, code: string, seconds: number) {
  const delay = cooldownSeconds(code, Number.isFinite(seconds) ? Math.min(seconds, 86400 * 30) : 0);
  const db = mongoose.connection.db;
  if (!delay || !db) return;
  const key = code === 'RATE_LIMITED' ? guardKey(url) : 'quick:proxy:gateway';
  await db.collection<{_id:string, until:Date}>('quick_scan_cooldowns').updateOne(
    { _id:key }, { $max:{ until:new Date(Date.now()+delay*1000) } }, { upsert:true });
}

export async function dispatchLimits(url: string) {
  const db = mongoose.connection.db;
  if (!db) return {delaySeconds:0, pauseProxy:false};
  const host = guardKey(url);
  const active = await db.collection<{_id:string, until:Date}>('quick_scan_cooldowns')
    .find({_id:{$in:[host,'quick:proxy:gateway']},until:{$gt:new Date()}}).toArray();
  const until = active.find(x=>x._id===host)?.until;
  return {delaySeconds:until ? Math.max(0,Math.ceil((until.getTime()-Date.now())/1000)) : 0,
          pauseProxy:active.some(x=>x._id==='quick:proxy:gateway')};
}
