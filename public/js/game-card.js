import { Chess } from '../vendor/chess.js';
import { pieceSVG } from './pieces.js';
import { modal } from './util.js';

export const GAME_CARD_WIDTH = 1000;
export const GAME_CARD_HEIGHT = 1220;
export const GAME_CARD_NAME = 'chess-club-result.png';

const RESULT = {
  w: { title: 'Победили белые', score: '1–0' },
  b: { title: 'Победили чёрные', score: '0–1' },
  draw: { title: 'Ничья', score: '½–½' },
};
const KINDS = { bot: 'Партия с ботом', friend: 'Партия с другом', local: 'Партия вдвоём' };

export function gameCardData(fen, result, mode) {
  if (typeof fen !== 'string' || fen.length > 128 || !Object.hasOwn(RESULT, result)) return null;
  try {
    return { board: new Chess(fen).board(), ...RESULT[result], mode: Object.hasOwn(KINDS, mode) ? KINDS[mode] : 'Итог партии' };
  } catch { return null; }
}

function pieceImage(type, color) {
  return new Promise((resolve, reject) => {
    const img = new Image(100, 100);
    const svg = pieceSVG(type, color).replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"');
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('piece image unavailable'));
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  });
}

export async function renderGameCard(data) {
  const tiles = data.board.flat().filter(Boolean);
  const pieceKeys = [...new Set(tiles.map(p => p.type + p.color))];
  const images = new Map(await Promise.all(pieceKeys.map(async k => [k, await pieceImage(k[0], k[1])])));
  const c = document.createElement('canvas');
  c.width = GAME_CARD_WIDTH; c.height = GAME_CARD_HEIGHT;
  const g = c.getContext('2d');
  if (!g) throw new Error('canvas unavailable');
  const gradient = g.createLinearGradient(0, 0, c.width, c.height);
  gradient.addColorStop(0, '#1b2940'); gradient.addColorStop(1, '#0f1420');
  g.fillStyle = gradient; g.fillRect(0, 0, c.width, c.height);

  const text = (value, x, y, size, color, weight = 600, align = 'left') => {
    g.textAlign = align;
    g.font = `${weight} ${size}px system-ui, sans-serif`;
    g.fillStyle = color;
    g.fillText(value, x, y);
  };
  g.fillStyle = '#d7b45f'; g.fillRect(70, 50, 46, 5);
  text('Шахматный клуб', 70, 111, 51, '#f4f6fb', 700);
  text(data.mode + ' · финальная позиция', 70, 154, 26, '#c2cdde', 500);
  text(data.title, 70, 224, 56, '#f4f6fb', 750);
  text(data.score, 928, 224, 60, '#eacc82', 750, 'right');

  const cell = 104, x0 = 84, y0 = 270, light = '#e8d4af', dark = '#96714e';
  g.fillStyle = '#d7b45f'; g.fillRect(x0 - 4, y0 - 4, cell * 8 + 8, cell * 8 + 8);
  data.board.forEach((rank, r) => rank.forEach((piece, f) => {
    const x = x0 + f * cell, y = y0 + r * cell;
    g.fillStyle = (r + f) % 2 ? dark : light;
    g.fillRect(x, y, cell, cell);
    if (piece) g.drawImage(images.get(piece.type + piece.color), x + 7, y + 7, cell - 14, cell - 14);
    if (f === 0) text(String(8 - r), x + 5, y + 19, 17, '#2b2118', 750);
    if (r === 7) text('abcdefgh'[f], x + cell - 7, y + cell - 7, 17, '#2b2118', 750, 'right');
  }));
  text('@pos_chess_club_bot', 84, 1177, 31, '#eacc82', 650);
  text('Шахматы в Telegram', 916, 1177, 24, '#c2cdde', 500, 'right');
  return new Promise((resolve, reject) => c.toBlob(blob => blob ? resolve(blob) : reject(new Error('PNG unavailable')), 'image/png'));
}

export async function openGameCard(payload, onClose) {
  const data = gameCardData(payload.fen, payload.result, payload.mode);
  if (!data) return;
  const m = modal(`
    <div role="dialog" aria-modal="true" aria-labelledby="share-card-title">
      <h3 id="share-card-title">Карточка партии</h3>
      <p class="muted" data-card-status role="status">Готовлю изображение…</p>
      <img class="ym-hide-content" data-card-image alt="Финальная позиция и результат партии"
        style="display:block;width:100%;max-width:290px;height:auto;margin:8px auto 12px;border-radius:12px" hidden>
      <div style="display:flex;flex-direction:column;gap:8px">
        <button type="button" class="btn primary block" data-card-share hidden>Поделиться изображением</button>
        <a class="btn block" data-card-download download="${GAME_CARD_NAME}" hidden>Скачать PNG</a>
        <button type="button" class="btn ghost block" data-card-close>Назад к результату</button>
      </div>
    </div>`, { dismissable: false });
  // Shared CSS sets button/img display. Explicitly protect the initial hidden states.
  const share = m.root.querySelector('[data-card-share]');
  const download = m.root.querySelector('[data-card-download]');
  const img = m.root.querySelector('[data-card-image]');
  const status = m.root.querySelector('[data-card-status]');
  const back = m.root.querySelector('[data-card-close]');
  for (const n of [img, share, download]) n.style.display = 'none';
  let url, closed = false, file;
  const close = () => {
    if (closed) return;
    closed = true; m.close(); onClose?.();
    if (url) setTimeout(() => URL.revokeObjectURL(url), 120000);
  };
  back.onclick = close;
  m.root.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key !== 'Tab') return;
    const actions = [share, download, back].filter(n => !n.hidden && !n.disabled);
    if (!actions.length) return;
    if (e.shiftKey && document.activeElement === actions[0]) { e.preventDefault(); actions.at(-1).focus(); }
    else if (!e.shiftKey && document.activeElement === actions.at(-1)) { e.preventDefault(); actions[0].focus(); }
  });
  back.focus();
  try {
    const png = await renderGameCard(data);
    if (closed || !m.root.isConnected) return;
    url = URL.createObjectURL(png);
    img.src = url; img.hidden = false; img.style.display = 'block';
    img.alt = `Финальная позиция. ${data.title}, ${data.score}`;
    download.href = url; download.hidden = false; download.style.removeProperty('display');
    status.textContent = 'На карточке нет имён игроков. Если загрузка не сработает, нажми и удерживай изображение.';
    try {
      file = new File([png], GAME_CARD_NAME, { type: png.type });
      if (typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] })) {
        share.hidden = false; share.style.removeProperty('display');
      }
    } catch { /* The PNG download still works when file sharing is unavailable. */ }
  } catch {
    if (!closed) status.textContent = 'Не удалось создать изображение. Можно вернуться и попробовать ещё раз.';
  }
  share.onclick = async () => {
    if (!file) return;
    try {
      // Invoke under the current click's user activation; do not generate or fetch a file here.
      share.disabled = true;
      await navigator.share({ files: [file] });
    } catch (e) {
      if (e?.name !== 'AbortError')
        status.textContent = 'Поделиться не получилось. Скачай PNG или нажми и удерживай изображение.';
    } finally { share.disabled = false; }
  };
}
