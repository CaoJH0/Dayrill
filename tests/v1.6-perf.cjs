// node tests/v1.6-perf.cjs [chrome|msedge]。设置 DAYRILL_REF 可测 Git 中的旧版 index.html。
// 每档使用相同的虚构排期。按 docs/roadmap.md 比较同机样本，不用耗时决定跨机器测试成败。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {execFileSync} = require('node:child_process');
const {chromium} = require('playwright');

function makePlan(columns,count,format='VerticalGantt/2') {
  const start = Date.UTC(2027,2,1)/86400000;
  const projects = Array.from({length:columns},(_,i)=>({id:'p'+i,name:'项目 '+(i+1)}));
  const items = [];
  for(let i=0;i<count/2;i++){
    const col=i%columns,a=start+(Math.floor(i/columns)*7+col*3)%365;
    const common={p:projects[col].id,status:'未开始',note:''};
    const child={...common,id:'n'+i,title:'节点 '+(i+1),a:a+2,parent:'t'+i,follow:true};
    if(format==='VerticalGantt/2')child.b=child.a;
    items.push({...common,id:'t'+i,title:'任务 '+(i+1),a,b:a+4},child);
  }
  return {projects,items,view:{start,span:30,months:0}};
}
module.exports={makePlan};

function summary(values) {
  assert.equal(values.length,20);
  const t=values.sort((a,b)=>a-b);
  return [(t[9]+t[10])/2,t[18],t[19]].map(n=>n.toFixed(1)).join(' / ');
}

async function measure(browser,html,columns,count) {
  const ctx=await browser.newContext({offline:true,viewport:{width:1440,height:900}});
  try{
    const errors=[];
    ctx.on('page',p=>p.on('pageerror',err=>errors.push(err.message)));
    const source=html.replace(/<script id="plan-data" type="application\/json">(.*?)<\/script>/,
      (block,raw)=>{
        const data=JSON.parse(raw);
        data.plan=makePlan(columns,count,data.format);
        return block.replace(raw,()=>JSON.stringify(data));
      });
    const url='https://dayrill.test/';
    await ctx.route(url,r=>r.fulfill({contentType:'text/html; charset=utf-8',body:source}));
    async function open(){
      const page=await ctx.newPage();
      await page.goto(url);
      assert.equal(await page.locator('.lane').count(),columns);
      return page;
    }
    const page=await open();
    await page.click('#search');
    const search=await page.evaluate(hits=>{
      const input=document.getElementById('searchInput'),status=document.getElementById('searchStatus');
      const samples=[];
      for(let i=-3;i<20;i++){
        // 每次从空查询开始，避免同一关键字的缓存影响采样。
        input.value='';input.dispatchEvent(new Event('input'));
        void document.body.offsetHeight;
        input.value='任务';
        const start=performance.now();
        input.dispatchEvent(new Event('input'));
        void document.body.offsetHeight;
        if(i>=0)samples.push(performance.now()-start);
        if(!status.textContent.includes('共 '+hits+' 条')||!document.querySelector('#searchResults [role=option]'))
          throw Error('搜索命中数或可见结果异常');
      }
      return samples;
    },count/2);
    await page.keyboard.press('Escape');
    // 从工期线中上部按下，避开端点和跟随节点。用同一指针触发真实的拖动处理器。
    const bar=page.locator('.period[data-key=t0]');
    const {x,y,width,height}=await bar.boundingBox();
    await page.mouse.move(x+width/2,y+height*.3);
    await page.evaluate(()=>document.addEventListener('pointerdown',e=>window.pressId=e.pointerId,{once:true}));
    await page.mouse.down();
    const drag=await page.evaluate(({x,y})=>{
      const plot=document.getElementById('plot'),step=(plot.clientHeight-24)/30;
      const samples=[];
      for(let i=-3;i<20;i++){
        const days=i%2?2:3;
        const event=new PointerEvent('pointermove',{pointerId:window.pressId,pointerType:'mouse',isPrimary:true,
          buttons:1,bubbles:true,clientX:x,clientY:y+step*days});
        const start=performance.now();
        plot.dispatchEvent(event);
        void document.body.offsetHeight;
        if(i>=0)samples.push(performance.now()-start);
        const dates=plot.querySelector('.period[data-key=t0]').getAttribute('aria-label');
        if(!dates.includes('3 月 '+(days+1)+' 日')||!dates.includes('3 月 '+(days+5)+' 日'))
          throw Error('没有按预期更新工期线 '+dates);
      }
      return samples;
    },{x:x+width/2,y:y+height*.3});
    await page.keyboard.press('Escape');
    await page.mouse.up();
    assert.match(await bar.getAttribute('aria-label'),/3 月 1 日/);
    await page.close();

    // 新页面中单独测量连续编辑，避免把搜索、拖动和其创建的临时节点计入历史开销。
    const edit=await open();
    const cdp=await ctx.newCDPSession(edit);
    async function heap(){
      await cdp.send('HeapProfiler.collectGarbage');
      return (await cdp.send('Runtime.getHeapUsage')).usedSize/1048576;
    }
    const before=await heap();
    for(let i=1;i<=80;i++)await edit.evaluate(i=>{
      document.querySelector('.period[data-key=t0]').click();
      const note=document.getElementById('note');
      if(note.value!==(i===1?'':'备注 '+(i-1)))throw Error('上次备注没有提交');
      note.value='备注 '+i;note.dispatchEvent(new Event('input',{bubbles:true}));
      document.getElementById('edit').requestSubmit();
    },i);
    const after=await heap();
    await edit.locator('.period[data-key=t0]').evaluate(b=>b.click());
    assert.equal(await edit.inputValue('#note'),'备注 80');
    assert.deepEqual(errors,[]);
    console.log(columns+' / '+count+'　搜索 '+summary(search)+'　拖动 '+summary(drag)+
      '　堆 '+before.toFixed(1)+' → '+after.toFixed(1)+'　增量 '+(after-before).toFixed(1));
  }finally{await ctx.close()}
}

async function main(){
  const ref=process.env.DAYRILL_REF;
  const html=ref?execFileSync('git',['show','--end-of-options',ref+':index.html'],{encoding:'utf8',windowsHide:true}):
    fs.readFileSync(require.resolve('../index.html'),'utf8');
  console.log(ref||'工作区','项目 / 安排　搜索与拖动为中位数 / P95 / 最慢（毫秒），堆占用为 MiB');
  for(const channel of process.argv.length>2?process.argv.slice(2):['chrome','msedge']){
    const browser=await chromium.launch({channel,headless:true});
    try{
      console.log(channel,browser.version());
      for(const [columns,count] of [[5,200],[20,2000],[50,5000]])await measure(browser,html,columns,count);
    }finally{await browser.close()}
  }
}
if(require.main===module)main().catch(error=>{console.error(error);process.exitCode=1});
