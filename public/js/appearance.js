// Бесплатные темы, сохраняются на этом устройстве.
import { el, esc, store, toast } from './util.js';
import { BOARD_THEMES } from './data-boards.js';
import { pieceSVG, PIECE_SETS } from './pieces.js';
import { sound } from './sound.js';

function miniBoard(theme, set) {
  let squares = '';
  for (let r = 0; r < 4; r++) for (let f = 0; f < 8; f++) {
    squares += `<div class="${(r + f) % 2 === 0 ? 'light' : 'dark'}" style="background:var(--sq-${(r + f) % 2 === 0 ? 'light' : 'dark'})"></div>`;
  }
  const row1 = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'].map(t => pieceSVG(t, 'b', set)).join('');
  const row2 = Array(8).fill(pieceSVG('p', 'b', set)).join('');
  const row3 = Array(8).fill(pieceSVG('p', 'w', set)).join('');
  const row4 = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'].map(t => pieceSVG(t, 'w', set)).join('');
  return `<div class="mini-board board" data-theme="${theme}" style="box-shadow:none;border-radius:9px">
    <div class="mb-squares">${squares}</div>
    <div class="mb-pieces">${row1}${row2}${row3}${row4}</div>
  </div>`;
}

let selected = 'board';
export function renderAppearance(root, focusIndex = null) {
  root.replaceChildren(el('p', 'muted appearance-note', 'Доски и фигуры бесплатны. Выбор сохраняется на этом устройстве.'));
  const tabs = el('div', 'seg-tabs');
  for (const [key, label] of [['board', 'Доски'], ['pieces', 'Фигуры']]) {
    const button = el('button', 'seg' + (key === selected ? ' on' : ''), label);
    button.type = 'button';
    button.setAttribute('aria-pressed', String(key === selected));
    button.onclick = () => { selected = key; sound.click(); renderAppearance(root); root.querySelector('.seg.on')?.focus({ preventScroll: true }); };
    tabs.appendChild(button);
  }
  root.appendChild(tabs);
  const grid = el('div', 'store-grid appearance-grid');
  const board = store.get('board', 'classic'), pieces = store.get('pieces', 'classic');
  const boardTab = selected === 'board';
  for (const [index, t] of (boardTab ? BOARD_THEMES : PIECE_SETS).entries()) {
    const current = (boardTab ? board : pieces) === t.id;
    const c = el('div', 'store-card');
    c.innerHTML = `${miniBoard(boardTab ? t.id : board, boardTab ? pieces : t.id)}
      <div class="s-title">${esc(t.name)}</div><p class="muted s-desc">${esc(t.desc || '')}</p>`;
    const b = el('button', 'btn sm block ' + (current ? 'green' : ''), current ? '✓ Используется' : 'Применить');
    b.type = 'button';
    b.dataset.index = index;
    b.setAttribute('aria-label', current ? `Используется: ${t.name}` : `Применить: ${t.name}`);
    b.setAttribute('aria-pressed', String(current));
    b.onclick = () => {
      if (current) return;
      const scroll = window.scrollY;
      store.set(selected, t.id); sound.click(); renderAppearance(root, index);
      window.scrollTo(0, scroll);
      toast(`Выбрано: ${t.name}`, 'ok');
    };
    c.appendChild(b); grid.appendChild(c);
  }
  root.appendChild(grid);
  if (focusIndex !== null) grid.querySelector(`[data-index="${focusIndex}"]`)?.focus({ preventScroll: true });
}
