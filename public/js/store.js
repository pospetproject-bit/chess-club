// Магазин: премиум, разборы/подсказки, курсы, отключение рекламы.
import { el, esc } from './util.js';
import { state, has, isPremium, purchase } from './api.js';
import { sound } from './sound.js';
import { PACKS, LESSONS } from './data-lessons.js?v=course-1';


const price = id => state.config?.catalog.find(p => p.id === id)?.stars ?? '?';

function buyBtn(productId, ownedKey, applyLabel, onApply) {
  if (ownedKey && has(ownedKey)) {
    const b = el('button', 'btn sm green block', applyLabel || '✓ Куплено');
    if (onApply) b.onclick = onApply;
    else { b.disabled = true; }
    return b;
  }
  const b = el('button', 'btn sm primary block', `${price(productId)} ⭐`);
  b.onclick = async () => { if (await purchase(productId)) { sound.coin(); renderStore(); } };
  return b;
}

export function renderStore(openAppearance = () => window.__cc_nav('appearance')) {
  const root = document.getElementById('store-content');
  root.innerHTML = '';
  const me = state.me;

  // --- премиум ---
  if (isPremium()) {
    const until = new Date(me.premium_until).toLocaleDateString('ru-RU');
    root.appendChild(el('div', 'premium-banner', `<h3>♛ Премиум активен</h3><p class="muted" style="color:#d8cdb2">Действует до ${until}. Всё включено: доски, фигуры, курсы, задачи, безлимитный разбор и подсказки, без рекламы.</p>`));
  } else {
    const banner = el('div', 'premium-banner');
    banner.innerHTML = `<h3>♛ Премиум — всё включено</h3>
      <ul>
        <li>Безлимитный разбор партий и подсказки</li>
        <li>Все курсы и вся библиотека задач</li>
        <li>Никакой рекламы</li>
      </ul>
      <button class="btn primary block" id="buy-premium">Оформить за ${price('premium_30d')} ⭐ / 30 дней</button>`;
    banner.querySelector('#buy-premium').onclick = async () => { if (await purchase('premium_30d')) renderStore(); };
    root.appendChild(banner);
  }

  const section = (title, sub = '') => {
    const s = el('div', 'store-section');
    s.appendChild(el('h3', '', title));
    if (sub) s.appendChild(el('p', 'muted', sub));
    root.appendChild(s);
    return s;
  };
  const wideCard = (s, { ico, title, desc, product, ownedKey, extra = '' }) => {
    const c = el('div', 'card store-wide');
    const info = el('div', 'store-wide-copy', `<h3>${ico} ${title}</h3><p class="muted">${desc}</p>${extra}`);
    const btnWrap = el('div', 'store-wide-price');
    btnWrap.appendChild(buyBtn(product, ownedKey, '✓ Активно'));
    c.append(info, btnWrap);
    s.appendChild(c);
  };

  // --- анализ и подсказки ---
  const s1 = section('📊 Разбор партий и подсказки', `Разбор партий с ботом — бесплатно и без ограничений. Платить нужно только за разбор партий с друзьями. Сейчас у вас: разборов — ${me?.analysis_credits ?? 0}, подсказок — ${me?.hints ?? 0}`);
  wideCard(s1, { ico: '🔍', title: 'Разбор 1 партии с другом', desc: 'Словами: где ошибка и почему, что было лучше, почему случился мат или пат.', product: 'analysis_1' });
  wideCard(s1, { ico: '📦', title: '10 разборов', desc: 'Пакет со скидкой 48% — для тех, кто растёт всерьёз.', product: 'analysis_10', extra: '<span class="badge green">выгодно</span>' });
  wideCard(s1, { ico: '💡', title: '20 подсказок', desc: 'Лучший ход стрелкой в партии с ботом. +1 бесплатно за просмотр рекламы.', product: 'hints_20' });

  // --- обучение ---
  const paidPacks = PACKS.filter(p => !p.free && p.product);
  const paidPackIds = new Set(paidPacks.map(p => p.id));
  const paidLessonsCount = LESSONS.filter(l => paidPackIds.has(l.pack)).length;
  const s2 = section('🎓 Обучение', `${PACKS.length} курсов · ${LESSONS.length} интерактивных уроков. Бесплатно: ${PACKS.filter(p => p.free).map(p => '«' + p.title + '»').join(', ')}.`);
  wideCard(s2, {
    ico: '🎁', title: 'Все платные курсы навсегда',
    desc: `${paidPacks.length} платных курсов и ${paidLessonsCount} уроков: дебюты, тактика, эндшпиль, атака, защита, позиционная игра и разбор шедевров классики.`,
    product: 'lessons_all', ownedKey: 'lessons:classics',
    extra: `<span class="badge green">выгода ${paidPacks.length * 19 - 149} ⭐</span>`,
  });
  const g2 = el('div', 'store-grid');
  for (const p of paidPacks) {
    const owned = has('lessons:' + p.id);
    const c = el('div', 'store-card');
    c.innerHTML = `<div class="s-ico">${p.ico}</div><div class="s-title">${esc(p.title)}</div>
      <div class="muted" style="font-size:11.5px;margin-bottom:8px">${LESSONS.filter(l => l.pack === p.id).length} уроков</div>`;
    c.appendChild(buyBtn(p.product, 'lessons:' + p.id, '✓ Куплен'));
    g2.appendChild(c);
  }
  s2.appendChild(g2);
  const openLearn = el('button', 'btn block sm', 'Открыть каталог уроков →');
  openLearn.style.marginTop = '10px';
  openLearn.onclick = () => window.__cc_nav('learn');
  s2.appendChild(openLearn);
  wideCard(s2, { ico: '🧩', title: 'Вся библиотека задач', desc: '219 задач с проверкой решения. Набор дня и «Шторм задач» — всегда бесплатно.', product: 'puzzles_pack', ownedKey: 'puzzles:all' });

  const appearance = el('button', 'btn block store-appearance-link', '♞ Бесплатные доски и фигуры →');
  appearance.type = 'button';
  appearance.onclick = openAppearance;
  root.appendChild(appearance);

  // --- без рекламы ---
  const s5 = section('🚫 Комфорт');
  wideCard(s5, { ico: '🚫', title: 'Без рекламы — навсегда', desc: 'Убирает рекламные показы между партиями. Разовая покупка.', product: 'no_ads', ownedKey: 'no_ads' });

  root.appendChild(el('p', 'muted', 'Оплата — Telegram Stars ⭐. Возвраты и вопросы: команда поддержки в боте (/paysupport). Покупки привязаны к вашему Telegram-аккаунту.'));
}
