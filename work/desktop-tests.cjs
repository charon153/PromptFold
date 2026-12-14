'use strict';
const fs = require('node:fs');
const assert = require('node:assert/strict');
const path = require('node:path');
const {spawn} = require('node:child_process');
const readline = require('node:readline');
const {chromium} = require('playwright');
const base = path.join(__dirname,'desktop-test');
const executable = path.join(base,'PromptFold.exe');
const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms));
async function until(condition, name) {
  for (let i=0; i<120; i++) { if (condition()) return; await sleep(50); }
  throw new Error('timeout: '+name);
}
async function run() {
  fs.mkdirSync(base, {recursive:true});
  fs.copyFileSync(path.join(__dirname,'..','outputs','PromptFold.exe'),executable);
  const proc = spawn(executable,['--no-browser'],{windowsHide:true,stdio:['ignore','pipe','pipe'],cwd:base});
  let first, browser, release;
  const lines = readline.createInterface({input:proc.stdout});
  lines.once('line',s=>{ first=s.trim(); });
  proc.on('error',e=>console.error(e.message));
  try {
    await until(()=>!!first,'host startup');
    const url = new URL(first);
    assert.equal(url.protocol,'http:');
    assert.equal(url.hostname,'127.0.0.1');
    browser = await chromium.launch({
      channel:process.env.PLAYWRIGHT_CHANNEL||'msedge',headless:true,
      args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-first-run','--proxy-server=http://127.0.0.1:1','--proxy-bypass-list=127.0.0.1']
    });
    const context = await browser.newContext({viewport:{width:1366,height:768},serviceWorkers:'block',locale:'zh-CN'});
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    const failures=[],blocked=[],sent=[],calls=[];
    let mode='success';
    page.on('pageerror',e=>failures.push(e.message));
    await page.addInitScript(()=>{
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{window.testClipboard = value;}}});
    });
    await page.route('**/*', async route=>{
      const req=route.request();
      const dest = new URL(req.url());
      if (dest.origin !== url.origin) {
        blocked.push(dest.hostname);
        return route.abort('blockedbyclient');
      }
      const action=dest.pathname;
      calls.push(action);
      // Explicitly allow only the local static page and heartbeat operations.
      if (req.method()==='GET' && [url.pathname,'/favicon.ico'].includes(action)) return route.continue();
      if (req.method()==='POST' && ['/ping','/close','/cancel'].includes(action)) return route.continue();
      if (action!=='/enhance') { blocked.push(action); return route.abort('blockedbyclient'); }
      sent.push(req.postDataJSON());
      if (mode==='cancel') {
        await new Promise(resolve=>{ release=resolve; });
        return route.abort('aborted').catch(()=>{});
      }
      if (mode==='fail') return route.fulfill({status:503,json:{error:'模拟精修失败'}});
      return route.fulfill({json:{result:'模拟文本'}});
    });
    await page.goto(url.href);
    await page.waitForFunction(()=>window.PromptBridge?.desktop && window.PromptBridge.available);
    const local = '做个小工具，把我的想法转成提示词，无需语音功能，只要文字输入';
    const input=page.locator('#source'), result=page.locator('#result');
    await page.locator('#ai').waitFor();
    await input.fill(local);
    await page.click('#generate');
    await result.waitFor();
    await page.locator('#detected').waitFor();
    const prompt = await result.inputValue();
    assert.match(prompt,/文字输入/);
    assert.match(prompt,/(?:无需|不需要)语音/);
    assert.match(prompt,/Prompt/);
    assert.equal(sent.length,0);
    await page.mouse.move(5,5);
    await page.evaluate(()=>document.fonts.ready);
    await page.waitForTimeout(400);
    assert.equal(await page.locator('dialog[open]').count(),0);
    assert.equal(await page.locator('#toast').isVisible(),false);
    await page.screenshot({path:path.join(base,'desktop.png'),animations:'disabled'});
    console.log('Desktop available, generated locally, no /enhance. Capture 1366x768.');
    await page.click('#copy');
    await page.waitForFunction(v=>window.testClipboard===v,prompt);
    await page.click('#historyBtn');
    await page.locator('#historyDialog[open]').waitFor();
    assert.ok((await page.locator('#historyList').innerText()).trim().length>0);
    await page.click('#historyDialog [data-close]');
    await page.click('#ai');
    await page.locator('#aiDialog[open]').waitFor();
    assert.equal(sent.length,0);
    await page.click('#aiDialog [data-close]');
    assert.equal(sent.length,0);
    assert.equal(await result.inputValue(),prompt);
    await page.click('#ai');
    await page.locator('#aiDialog[open]').waitFor();
    assert.equal(sent.length,0);
    await page.click('#acceptAI');
    await page.waitForFunction(()=>document.querySelector('#result').value==='模拟文本');
    assert.equal(sent.length,1);
    assert.equal(sent[0].text,local);
    assert.equal(sent[0].context,'');
    console.log('Clipboard adapter, history, decline and pre-confirmation blocks, simulated success verified.');
    mode='fail';
    await page.click('#ai');
    await page.waitForFunction(()=>document.querySelector('#toastText').textContent.includes('模拟精修失败'));
    assert.equal(await result.inputValue(),'模拟文本');
    mode='cancel';
    await page.click('#ai');
    await page.locator('#cancel').waitFor();
    await until(()=>!!release,'intercepting cancellation');
    await page.click('#cancel');
    await until(()=>calls.includes('/cancel'),'cancel dispatch');
    release();
    await page.waitForFunction(()=>document.querySelector('#toastText').textContent.includes('已停止精修'));
    assert.equal(await result.inputValue(),'模拟文本');
    await page.click('#generate');
    assert.equal(await result.inputValue(),prompt);
    assert.equal(sent.length,3);
    assert.deepEqual(blocked,[]);
    assert.deepEqual(failures,[]);
    console.log('Simulated failure and stop preserve prior result. Regeneration passes. No external page requests or JS errors.');
    await context.close();
  } finally {
    if (release) release();
    if (browser) await browser.close();
    lines.close();
    if (proc.exitCode===null) {
      proc.kill();
      await until(()=>proc.exitCode!==null || proc.signalCode!==null,'host shutdown');
    }
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
