// A local play log for playtests: key moments of each session, kept in this browser only
// (nothing is sent anywhere). Export it from Settings → Gameplay and share the file if you like.
const KEY = 'pq-log', MAX = 1500;
let list = null, session = '';

function load() {
  if (list) return list;
  try { list = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { list = []; }
  if (!Array.isArray(list)) list = [];
  session = Math.random().toString(36).slice(2, 10);
  return list;
}

/** Adds one event: { event, sessionId, at (ISO time), ...fields }. */
export function logEvent(event, fields = {}) {
  const l = load();
  l.push({ event, sessionId: session, at: new Date().toISOString(), ...fields });
  if (l.length > MAX) l.splice(0, l.length - MAX);
  clearTimeout(logEvent.t);
  logEvent.t = setTimeout(flush, 2000);
}

export function flush() { try { localStorage.setItem(KEY, JSON.stringify(load())); } catch { /* storage full or blocked */ } }
export const playLog = () => JSON.stringify(load(), null, 1);
export function clearLog() { list = []; flush(); }
