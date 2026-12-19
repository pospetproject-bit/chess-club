import assert from 'node:assert/strict';
import puppeteer from 'puppeteer';
import { LESSONS } from '../public/js/data-lessons.js';
const base=process.env.E2E_BASE || 'http://127.0.0.1:3000';
const b=await puppeteer.launch({headless:'shell',args:['--no-sandbox','--disable-dev-shm-usage']});
const errors=[];
const mates=LESSONS.filter(l=>l.pack==='mates');
const id='resume-test-' + Date.now();
const envHeaders=id=>({'Content-Type':'application/json','x-demo-id':id});
try{
 for(const l of mates.slice(0,3)) {
  const r=await fetch(base+'/api/lessons/done',{method:'POST',headers:envHeaders(id),body:JSON.stringify({id:l.id})});
  assert.equal(r.status,200);
 }
 const own=(await (await fetch(base+'/api/me',{headers:envHeaders(id)})).json()).user;
 assert.deepEqual(own.lesson_ids,mates.slice(0,3).map(l=>l.id));
 const foreign=await (await fetch(base+'/api/profile/'+own.id,{headers:envHeaders(id+'-other')})).json();
 assert(!Object.hasOwn(foreign.profile,'lesson_ids'));
 for(const [width, current, expected, label] of [[320,id,mates[3],'Продолжить обучение'],[390,id+'-other',LESSONS.find(l=>l.pack==='basics'),'Начать с основ']]){
  const ctx=await b.createBrowserContext();const p=await ctx.newPage();
  p.on('pageerror', e=>errors.push(e.message));
  await p.setViewport({width,height:844,isMobile:true,hasTouch:true,deviceScaleFactor:1});
  await p.evaluateOnNewDocument(value=>localStorage.setItem('cc_demo_id',JSON.stringify(value)),current);
  await p.goto(base+'/#tab=learn',{waitUntil:'domcontentloaded'});
  await p.waitForSelector('#screen-learn.active #resume-lesson',{visible:true});
  assert.equal(await p.$eval('#resume-lesson',x=>x.textContent),label);
  assert.equal(await p.$eval('#resume-lesson-title',x=>x.textContent),expected.title);
  assert.equal(await p.$eval('.resume-lesson-card',x=>x.getBoundingClientRect().right <= document.documentElement.clientWidth),true);
  const purchases=[];p.on('request',req=>{if(/api\/(invoice|demo-purchase)/.test(req.url()))purchases.push(req.url());});
  await p.tap('#resume-lesson'); await p.waitForSelector('#screen-lesson.active #ls-text');
  assert.equal(await p.$eval('#ls-text',x=>x.textContent),expected.steps[0].text);
  assert.deepEqual(purchases,[]);
  await p.reload({waitUntil:'domcontentloaded'});
  await p.waitForSelector('#screen-learn.active #resume-lesson-title');
  assert.equal(await p.$eval('#resume-lesson-title',x=>x.textContent),expected.title);
  await ctx.close();
 }
 assert.deepEqual(errors,[]);
 console.log('PASS browser: on-device resume plus server progress; fourth lesson at 320px, newcomer at 390px, no private detail exposed to other profile.');
} finally { await b.close(); }
