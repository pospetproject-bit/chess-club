import { myId } from './api.js';
import { inTelegram, initData } from './tg.js';
import { store } from './util.js';

async function challengeRequest(path, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (inTelegram) headers['x-tg-init-data'] = initData;
  else {
    headers['x-demo-id'] = myId().slice('demo-'.length);
    headers['x-demo-name'] = encodeURIComponent(store.get('demo_name') || 'Гость');
  }
  const resp = await fetch('/api/storm/challenges' + path, {
    headers, method: body === undefined ? 'GET' : 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  const result = await resp.json();
  if (!resp.ok) throw new Error(result.error || 'network');
  return result;
}

export const createStormChallenge = (ids, proof) => challengeRequest('', { ids, proof });
export const fetchStormChallenge = id => challengeRequest('/' + encodeURIComponent(id));
export const finishStormChallenge = (id, proof) => challengeRequest('/' + encodeURIComponent(id) + '/finish', proof);

export function stormChallengeLink(id, config) {
  if (config?.botUsername && config?.appShortName)
    return `https://t.me/${config.botUsername}/${config.appShortName}?startapp=sc_${id}`;
  if (config?.botUsername)
    return `https://t.me/${config.botUsername}?start=sc_${id}`;
  return `${location.origin}${location.pathname}#stormChallenge=${id}`;
}

export function shareStormChallenge(link, score) {
  const text = `⚡ Побей мой результат в «Шторме задач»: мой счёт ${score}. У тебя будут те же задачи!`;
  const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`;
  const tg = window.Telegram?.WebApp;
  if (tg?.openTelegramLink) tg.openTelegramLink(shareUrl);
  else window.open(shareUrl, '_blank', 'noopener');
}
