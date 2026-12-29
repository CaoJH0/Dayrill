// node tests/v1.6-search.cjs [chrome|msedge]。离线检查大列表、键盘定位与中文输入。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium} = require('playwright');
const {makePlan} = require('./v1.6-perf.cjs');
const html = fs.readFileSync(require.resolve('../index.html'),'utf8');
const raw = html.match(/<script id="plan-data" type="application\/json">(.*?)<\/script>/)[1];
const data = JSON.parse(raw);
data.plan=makePlan(50,5000);
const {items}=data.plan;
const expected=items.filter(o=>o.b).sort((a,b)=>a.a-b.a);
for(let i=0;i<expected.length;i+=3)expected[i].note='备注中也有任务名称';
const lastNode=items.at(-1);
lastNode.title='跨年演出'.repeat(35)+'终场';
lastNode.note='交接说明'.repeat(200)+'舞台联络 <现场>';
const fixture=html.replace(raw,()=>JSON.stringify(data).replace(/</g,'\\u003c'));

async function test(channel){
  const browser=await chromium.launch({channel,headless:true});
  try{
    const page=await browser.newPage({offline:true,viewport:{width:1440,height:900}});
    page.setDefaultTimeout(6000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const url='https://dayrill.test/';
    await page.route(url,r=>r.fulfill({contentType:'text/html;charset=utf-8',body:fixture}));
    await page.goto(url);
    const press=key=>page.keyboard.press(key);
    const input=page.locator('#searchInput'),list=page.locator('#searchResults');
    const status=()=>page.innerText('#searchStatus');
    async function check(i){
      const row=list.locator('[aria-selected=true]');
      assert.equal(await row.count(),1);
      assert.equal(await row.getAttribute('id'),await input.getAttribute('aria-activedescendant'));
      assert.equal(await row.getAttribute('aria-setsize'),'2500');
      assert.equal(await row.getAttribute('aria-posinset'),String(i+1));
      assert.equal(await row.locator('.line .clip').innerText(),expected[i].title);
      assert.ok(await row.evaluate(el=>{
        const r=el.getBoundingClientRect(),box=el.closest('[role=listbox]').getBoundingClientRect();
        return r.top>=box.top-1&&r.bottom<=box.bottom+1;
      }));
    }
    await press('Control+k');await input.fill('任务');
    assert.match(await status(),/共 2500 条/);
    assert.ok(await list.locator('[role=option]').count()<=40);
    await check(0);
    for(const [key,index] of [['ArrowUp',2499],['ArrowDown',0],['End',2499],['ArrowUp',2498],['Home',0]]){
      await press(key);await check(index);
    }
    // 在不同高度的结果行之间滚动，核对每一屏都连续且覆盖全部命中。
    const rows=await list.evaluate(el=>{
      const seen=new Map(),box=el.getBoundingClientRect();
      for(let step=0;step<1000;step++){
        el.dispatchEvent(new Event('scroll'));
        const options=el.querySelectorAll('[role=option]');
        if(options.length>40)throw Error('滚动后仍应按需显示');
        let y=box.top;
        for(const row of options){
          const r=row.getBoundingClientRect();
          if(r.bottom<=box.top||r.top>=box.bottom)continue;
          if(r.top>y+1)throw Error('可见结果之间存在空隙');
          y=r.bottom;
          seen.set(Number(row.getAttribute('aria-posinset')),row.querySelector('.line .clip').textContent);
        }
        if(y<box.bottom-1)throw Error('结果未填满可见区域');
        if(el.scrollTop+el.clientHeight>=el.scrollHeight-1)break;
        el.scrollTop+=Math.floor(el.clientHeight*.85);
      }
      return [...seen];
    });
    assert.deepEqual(rows,expected.map((o,i)=>[i+1,o.title]));
    await list.evaluate(el=>el.scrollTop=el.scrollHeight/2);
    await page.waitForFunction(()=>!document.querySelector('[aria-posinset="2500"]'));
    const middle=list.locator('[role=option][aria-posinset="1251"]');
    const id=expected[1250].id;
    await middle.click();
    assert.ok(await page.isVisible('.located[data-key="'+id+'"]'));
    await page.setViewportSize({width:320,height:660});
    await press('Control+k');await input.fill('任务');await press('End');await check(2499);
    await input.evaluate(el=>{
      el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
      el.value='wutai';
      el.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true}));
      el.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,isComposing:true,key:'Enter'}));
    });
    assert.match(await status(),/共 2500 条/);
    await input.evaluate(el=>{
      el.value='舞台联络';
      el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:el.value}));
    });
    assert.match(await status(),/共 1 条/);
    assert.equal(await list.locator('mark').innerText(),'舞台联络');
    assert.match(await list.innerText(),/<现场>/);
    assert.equal(await list.locator('.line .clip').textContent(),lastNode.title);
    assert.ok(await list.evaluate(el=>el.scrollWidth===el.clientWidth&&el.scrollHeight===el.clientHeight));
    await press('Enter');
    assert.ok(await page.isVisible('.located[data-key="'+lastNode.id+'"]'));
    await press('Control+k');await input.fill('任务');await press('End');await input.fill('');
    assert.equal(await input.getAttribute('aria-expanded'),'false');
    assert.equal(await input.getAttribute('aria-activedescendant'),null);
    assert.equal(await list.locator('[role=option]').count(),0);
    assert.deepEqual(errors,[]);
    console.log(channel,'通过 2500 条搜索结果、连续滚动、键盘首尾、辅助信息和中文备注定位检查');
  }finally{await browser.close()}
}
(async()=>{
  for(const channel of process.argv.length>2?process.argv.slice(2):['chrome','msedge'])await test(channel);
})().catch(e=>{console.error(e);process.exitCode=1});
