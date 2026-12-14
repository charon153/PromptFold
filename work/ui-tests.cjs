// Run with Node and Playwright installed. Opens a new, temporary headless browser profile.
// Pass the standalone HTML as an optional first argument, e.g. node work/ui-tests.cjs outputs/PromptFold.html
const {chromium} = require('playwright');
const {pathToFileURL} = require('node:url');
const {resolve,join} = require('node:path');
const assert = require('node:assert/strict');
const file=pathToFileURL(process.argv[2]?resolve(process.argv[2]):join(__dirname,'editor.html')).href;
const shots=process.env.SHOT_DIR||__dirname;
const errors=[];
const badRequests=[];
(async()=>{
  const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||'msedge'});
  try{
    const p=await browser.newPage({viewport:{width:1366,height:768}});
    p.setDefaultTimeout(4000);
    p.on('pageerror',e=>errors.push(String(e)));
    await p.route(/^https?:\/\//,async route=>{badRequests.push(route.request().url()); await route.abort();});
    // Isolate the system clipboard from test content.
    await p.addInitScript(()=>{
      let value='';
      Object.defineProperty(navigator,'clipboard',{value:{
        readText:async()=>value,writeText:async s=>{value=s;}
      }});
    });
    const get=id=>p.locator('#'+id);
    const click=id=>get(id).click();
    const read=id=>get(id).inputValue();
    const shot=name=>p.screenshot({path:join(shots,name+'.png')});
    const checkWidth=async()=>{
      const [scroll,inner]=await p.evaluate(()=>[document.documentElement.scrollWidth,window.innerWidth]);
      assert.ok(scroll<=inner,'horizontal overflow '+scroll+'/'+inner);
    };
    await p.goto(file);
    assert.equal(await p.evaluate(()=>!!window.PromptEngine),true);
    assert.equal(await get('ai').isVisible(),false);
    await shot('empty');
    await checkWidth();
    await click('generate');
    assert.equal(await read('result'),'');
    await click('examplesBtn');
    await p.locator('.example').first().click();
    assert.match(await read('source'),/Python/);
    await click('generate');
    const initial=await read('result');
    assert.match(initial,/Python/);
    assert.match(initial,/覆盖/);
    await get('detected').waitFor();
    await shot('filled');
    const revised=initial+'\n保持 UTF-8 编码。';
    await get('result').fill(revised);
    await click('copy');
    assert.equal(await p.evaluate(()=>navigator.clipboard.readText()),revised);
    await click('clearBtn');
    assert.equal(await read('source'),'');
    assert.equal(await read('result'),'');
    await click('undo');
    assert.equal(await read('result'),revised);
    await click('clearBtn');
    await click('historyBtn');
    await p.locator('.record').first().click();
    assert.equal(await read('result'),revised);
    await click('clearBtn');
    await click('pasteBtn');
    assert.equal(await read('source'),revised);
    await click('examplesBtn');
    await p.locator('.example').nth(1).click();
    await click('toggleExtra');
    await get('context').fill('必须出现 12345。');
    await p.locator('input[value="detailed"]').check({force:true});
    await get('source').press('Control+Enter');
    assert.match(await read('result'),/12345/);
    assert.match(await read('result'),/B\+/);
    await get('source').fill(' \n \n');
    await get('source').press('Control+Enter');
    assert.match(await read('result'),/12345/);
    await get('scene').selectOption('writing');
    await get('source').fill('分析这段文字 <img onerror=evil src=x> 👋🏻 42');
    await click('generate');
    assert.equal(await p.locator('img').count(),0);
    await click('historyBtn');
    assert.equal(await p.locator('img').count(),0);
    await p.keyboard.press('Escape');
    await click('clearBtn');
    await p.evaluate(()=>navigator.clipboard.writeText('生成测试用例。' + 'Abc 中文\n'.repeat(4700)+'EXTRA_9999'));
    await click('pasteBtn');
    await click('generate');
    assert.match(await read('result'),/EXTRA_9999/);
    await p.reload();
    assert.equal(await read('source'),'');
    assert.equal(await get('historyCount').isVisible(),false);
    await p.setViewportSize({width:390,height:844});
    await shot('mobile');
    await click('examplesBtn');
    await p.locator('.example').nth(2).click();
    await click('generate');
    assert.match(await read('result'),/200/);
    await click('copy');
    assert.equal(await p.evaluate(()=>navigator.clipboard.readText()),await read('result'));
    console.log('PASS local generation / editing / isolated clipboard / clear / undo / history / keyboard / extra / long input / mobile');
    await p.evaluate(()=>{
      // Never call a real online service.
      window.calls=[];
      window.PromptBridge={available:true,desktop:true,enhance:async (data,signal)=>{
        calls.push(data);
        if(calls.length===1) return await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new DOMException('取消','AbortError'))));
        if(calls.length===2) throw new Error('模拟精修失败。');
        return '模拟本地响应 123456。';
      }};
      window.dispatchEvent(new Event('promptbridgechange'));
    });
    for(const width of [320,360,386,390,412,640,800,801,900,960,1024,1280,1366]){
      await p.setViewportSize({width,height:724});
      await checkWidth();
      const overflow=await p.evaluate(()=>[...document.querySelectorAll('.head,.base,.toolbar,.bar')].filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className));
      assert.deepEqual(overflow,[],'controls overflow at '+width+': '+overflow);
    }
    const prev=await read('result');
    await click('ai');
    await get('aiDialog').waitFor();
    await p.keyboard.press('Escape');
    assert.equal(await p.evaluate(()=>calls.length),0);
    await click('ai');
    await click('acceptAI');
    assert.equal(await get('source').isEditable(),false);
    assert.equal(await get('scene').isEnabled(),false);
    await p.keyboard.press('Control+Enter');
    await click('cancel');
    assert.equal(await read('result'),prev);
    assert.equal(await p.evaluate(()=>calls.length),1);
    await click('ai');
    assert.equal(await read('result'),prev);
    assert.match(await get('toastText').textContent(),/模拟精修失败/);
    await click('ai');
    assert.match(await read('result'),/123456/);
    assert.deepEqual(await p.evaluate(()=>Object.keys(calls[2]).sort()),['context','depth','scene','text']);
    assert.equal(await get('source').isEditable(),true);
    assert.deepEqual(errors,[]);
    assert.deepEqual(badRequests,[]);
    console.log('PASS responsive sizes / simulated opt-in, cancel, error and completion; no HTTP requests');
  } finally {await browser.close();}
})().catch(err=>{console.error(String(err.stack||err).slice(0,1200));console.error(errors);process.exitCode=1;});
