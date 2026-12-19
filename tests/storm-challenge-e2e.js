import assert from 'node:assert/strict';
import puppeteer from 'puppeteer';
const base=process.env.E2E_BASE || 'http://127.0.0.1:3000';
let browser;
const errors=[];
try {
 browser=await puppeteer.launch({headless:'shell',args:['--no-sandbox','--disable-dev-shm-usage']});
 async function player() {
   const ctx=await browser.createBrowserContext();
   const p=await ctx.newPage();
   await p.setViewport({width:390,height:844,isMobile:true,hasTouch:true,deviceScaleFactor:1});
   p.on('pageerror', e=>errors.push(e.message));
   return p;
 }
 function choose() {
   return async flag => {
     const {STORM_POOL}=await import('/js/data-puzzles.js');
     const {parseFenPieces}=await import('/js/board.js');
     const {Chess}=await import('/vendor/chess.js');
     const key=[...document.querySelectorAll('#st-board .piece')].map(n=>n.dataset.sq+':'+n.dataset.c+n.dataset.t).sort().join(',');
     const p=STORM_POOL.find(p=>{
       const map=parseFenPieces(p.fen);
       return Object.keys(map).sort().map(sq=>sq+':'+map[sq].c+map[sq].t).sort().join(',')===key;
     });
     if (!p) throw Error('undefined test puzzle');
     const m=flag ? { from:p.solution[0].slice(0,2), to:p.solution[0].slice(2,4), promotion:p.solution[0].slice(4) } :
       new Chess(p.fen).moves({ verbose:true }).find(m => !m.promotion && m.from+m.to!==p.solution[0].slice(0,4));
     return [p.id,m.from,m.to,m.promotion || ''];
   };
 }
 async function move(p, correct) {
   const [id,from,to,promo]=await p.evaluate(choose(),correct);
   await p.tap(`#st-board .sq[data-sq="${from}"]`); await p.tap(`#st-board .sq[data-sq="${to}"]`);
   if (promo) await p.tap(`#st-board .promo-picker button[data-t="${promo}"]`);
   return id;
 }
 async function lose(p) {
   for(let i=0;i<20;i++) {
     if(await p.$('.modal .result-title')) break;
     await move(p,false);
     await new Promise(r=>setTimeout(r,740));
   }
   await p.waitForSelector('.modal .result-title');
 }
 const source=await player();
 await source.goto(base,{waitUntil:'domcontentloaded'});
 await source.waitForSelector('#screen-home.active');
 await source.evaluate(()=>window.__cc_nav('puzzles'));
 await source.tap('#puzzle-storm .btn.primary');
 const first=await move(source,true);
 await new Promise(r=>setTimeout(r,460));
 const second=await source.evaluate(choose(),false);
 await lose(source);
 await source.tap('[data-a=share]');
 await source.waitForSelector('[data-storm-link]');
 const link=await source.$eval('[data-storm-link]',el=>el.value);
 assert(link.startsWith(base+'/#stormChallenge='));
 const recipient=await player();
 // Browser link has a private capability, not a user id or a score.
 const challengeRequests=[];
 recipient.on('request',req=>{if(req.url().includes('/api/storm'))challengeRequests.push([req.method(),req.url()]);});
 await recipient.goto(link,{waitUntil:'domcontentloaded'});
 await recipient.waitForSelector('[data-a=take]');
 assert.match(await recipient.$eval('.modal p',e=>e.textContent),/Результат друга: 1/);
 await recipient.evaluate(()=>document.querySelector('[data-a=take]').click());
 await recipient.waitForSelector('#screen-storm.active #st-board .piece');
 assert.equal(await move(recipient,true),first);
 await new Promise(r=>setTimeout(r,460));
 assert.equal(await move(recipient,true),second[0]);
 await new Promise(r=>setTimeout(r,460));
 await lose(recipient);
 assert.match(await recipient.$eval('.modal .result-title',e=>e.textContent),/побил/);
 assert.equal(challengeRequests.filter(([method,url])=>method==='POST' && url.endsWith('/api/storm')).length,0);
 const state=await recipient.evaluate(async()=>{const {state}=await import('/js/api.js');return pick(state.me);function pick(x){return [x.storm_best,x.storm_runs];}});
 assert.deepEqual(state,[0,0]);
 await recipient.goto(base+'/?invalid-test#stormChallenge=xxxxxxxxxxxxxxxxxxxxxxxx',{waitUntil:'domcontentloaded'});
 await recipient.waitForSelector('[data-a=regular]');
 assert.deepEqual(errors,[]);
 console.log('PASS browser: shared result, identical first two puzzles, 2>1 from a second mobile user, normal records unchanged, stale link fallback.');
} finally { await browser?.close(); }
