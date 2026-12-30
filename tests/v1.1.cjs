// 需要 Node.js、Playwright 和桌面浏览器。运行 node tests/v1.1.cjs [chrome|msedge]
// 只使用虚构排期、内存文件和浏览器临时下载，不会调用系统选取器或写回原文件。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const entry = require.resolve('../index.html');
const html = fs.readFileSync(entry, 'utf8');
const record = text => text.match(/<script id="plan-data" type="application\/json">(.*?)<\/script>/)[1];
const raw = record(html);
const start = Date.UTC(2024, 0, 1) / 86400000;
const task = (n, a, b, status='已完成') => ({
  id:'t'+n, p:'p1', title:'任务'+n, a:start+a, b:start+b, status, note:'原备注'
});
const legacyTask = task(1,8,18);
delete legacyTask.note;
const legacyNode = {id:'n',p:'p1',a:start+10,parent:'t1',title:'节点',status:'未开始',critical:false};
const legacyItems = [legacyTask,legacyNode];
const settle = page => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
const guarded = page => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', {cancelable:true})));
async function checkStack(locator,items) {
  const rows = await locator.evaluateAll(els=>els.map(el=>{
    const {top,bottom} = el.getBoundingClientRect();
    return {top,bottom,ids:el.dataset.key.split(',')};
  }));
  assert.deepEqual(rows.flatMap(row=>row.ids),items.map(o=>o.id));
  assert.ok(rows.every((row,i)=>!i||row.top>=rows[i-1].bottom));
  return rows;
}

async function test(channel) {
  const browser = await chromium.launch({channel, headless:true});
  try {
    const ctx = await browser.newContext({offline:true, viewport:{width:1440, height:785}});
    ctx.setDefaultTimeout(5000);
    const errors = [];
    ctx.on('page', p => p.on('pageerror', e => errors.push(e.message)));
    const page = await ctx.newPage();
    const url = 'https://dayrill.test/';
    let source;
    await page.route(url, route => route.fulfill({contentType:'text/html; charset=utf-8', body:source}));
    async function load(items, span=90) {
      const data = JSON.parse(raw);
      data.plan.items = items;
      data.plan.view = {start,span,months:0};
      source = html.replace(raw, JSON.stringify(data));
      await page.goto(url);
      await page.waitForSelector('.lane');
      await settle(page);
    }
    const undo = () => page.keyboard.press('Control+z');
    const esc = () => page.keyboard.press('Escape');
    const act = key => page.click('.formfoot [data-act="'+key+'"]:visible');
    const columns = () => page.evaluate(() => {
      const scroller = document.querySelector('#scroller');
      const read = sel => [...document.querySelectorAll(sel)].map(el => {
        const {x,width} = el.getBoundingClientRect();
        return {id:el.dataset.p,x,width};
      });
      return {heads:read('.colhead'), lanes:read('.lane'), overflow:scroller.scrollWidth-scroller.clientWidth};
    });
    async function checkColumns(order) {
      const {heads,lanes,overflow} = await columns();
      assert.deepEqual(heads,lanes);
      assert.deepEqual(heads.map(h=>h.id),order);
      assert.equal(overflow,0);
      assert.equal(heads.find(h=>h.id==='p1').width,514);
    }
    await load([task(1,3,20,'进行中'),task(2,3,20),task(3,3,20),task(4,3,20)]);
    const initial = ['p1','p2','p3','p4','p5'];
    await checkColumns(initial);
    async function reorder(from,to) {
      const names = page.locator('.name');
      await names.nth(from).dragTo(names.nth(to));
      await settle(page);
    }
    await reorder(0,4);
    await checkColumns(['p2','p3','p4','p5','p1']);
    await reorder(0,4);
    await checkColumns(['p3','p4','p5','p1','p2']);
    await page.locator('.name').nth(4).press('Alt+ArrowLeft');
    await checkColumns(['p3','p4','p5','p2','p1']);
    await undo(); await undo(); await undo();
    await checkColumns(initial);
    await page.click('#more');
    assert.doesNotMatch(await page.innerText('#storage'),/未保存/);
    assert.equal(await guarded(page),false);

    const dense = Array.from({length:45},(_,i)=>task(i,2*i,2*i+1));
    await load(dense);
    await checkStack(page.locator('.tag'),dense);
    assert.equal(await page.locator('.period').count(),dense.length);
    const group = page.locator('.tag.bundle').first();
    const ids = (await group.getAttribute('data-key')).split(',');
    await group.click();
    assert.deepEqual(await page.locator('#pop [data-open]').evaluateAll(els=>els.map(el=>el.dataset.open)),ids);
    await page.locator('#pop [data-open]').last().click();
    assert.equal(await page.inputValue('#title'),dense.find(o=>o.id===ids.at(-1)).title);
    await esc();
    await group.click();
    await act('expand');
    for (const id of ids) assert.ok(await page.locator('.tag[data-key="'+id+'"]').isVisible());

    const node = {id:'n',p:'p1',a:start+10,parent:'t1',title:'节点',status:'未开始',note:'',follow:true};
    const nodes = dense.map(t=>({...node,id:'n'+t.id,parent:t.id,a:t.a}));
    await load([...dense,...nodes]);
    const pins = await checkStack(page.locator('.point'),nodes);
    await page.locator('.point.group').first().click();
    assert.deepEqual(await page.locator('#pop .owner').allTextContents(),dense.slice(0,pins[0].ids.length).map(o=>o.title));
    await esc();

    await load([task(1,8,18),node,{...node,id:'fixed',a:start+15,follow:false}],30);
    await page.click('.tag.t');
    await page.fill('#note','尚未提交的备注');
    await act('delete');
    assert.equal(await guarded(page),true);
    await act('cancel');
    assert.equal(await page.inputValue('#note'),'尚未提交的备注');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'note');
    await act('delete');
    await act('keep');
    assert.equal(await page.locator('.point:not(.in)').count(),2);
    await undo();
    assert.equal(await page.locator('.point.in').count(),2);
    await page.click('.point[data-key="n"]');
    await page.uncheck('#follow');
    await act('delete');
    await esc();
    assert.equal(await page.isChecked('#follow'),false);
    await esc();
    await page.locator('.config').first().click();
    await page.fill('#projectTitle','新项目名');
    await act('delete');
    await page.mouse.click(2,2);
    assert.equal(await page.inputValue('#projectTitle'),'新项目名');
    await esc();
    assert.equal(await guarded(page),false);

    // 只观察整个绘图区被替换的次数和日期，不计悬停高亮。
    const dates = () => page.locator('.period,.point').evaluateAll(els=>els.map(el=>el.getAttribute('aria-label')));
    const original = await dates();
    const step = await page.locator('#plot').evaluate(el => (el.clientHeight-24)/30);
    const {x,y} = await page.locator('.tag.t').boundingBox();
    const drag = async () => {
      await page.mouse.move(x+6,y+8);
      await page.mouse.down();
      await page.mouse.move(x+6,y+8+step);
    };
    await drag();
    await esc();
    await page.mouse.up();
    assert.deepEqual(await dates(),original);
    assert.equal(await guarded(page),false);
    await page.evaluate(()=>{
      window.framesSeen = [];
      new MutationObserver(changes=>{
        for(const change of changes)for(const el of change.addedNodes){
          const bar=el.querySelector('.period');
          if(bar)window.framesSeen.push(bar.getAttribute('aria-label'));
        }
      }).observe(document.querySelector('#plot'),{childList:true});
    });
    await drag();
    await page.mouse.up();
    const moved = await dates();
    assert.notEqual(moved[0],original[0]);
    assert.notEqual(moved[1],original[1]);
    assert.equal(moved[2],original[2]);
    const frames = await page.evaluate(()=>window.framesSeen);
    assert.ok(frames.length>0&&frames.length<=2&&frames.every(date=>date===moved[0]));
    assert.equal(await guarded(page),true);
    await undo();
    assert.deepEqual(await dates(),original);
    assert.equal(await guarded(page),false);

    // 旧文件允许省略备注和跟随标记。先看后改，关闭未编辑的卡片不能改变脏状态。
    await load(legacyItems,30);
    await viewLegacyItems(page);
    assert.ok(await page.isDisabled('#undo'));
    assert.doesNotMatch(await page.innerText('#storage'),/未保存/);
    assert.equal(await guarded(page),false);
    await page.click('.tag.t');await page.fill('#title','修改任务名');await page.press('#title','Enter');
    await viewLegacyItems(page);
    assert.equal(await guarded(page),true);
    await undo();
    assert.equal(await guarded(page),false);
    assert.ok(await page.isEnabled('#redo'));
    await page.click('.point[data-key=n]');
    await page.uncheck('#follow');await page.check('#critical');
    await page.click('#edit button[type=submit]');
    await undo();assert.equal(await guarded(page),false);
    await page.keyboard.press('Control+Shift+z');
    const [download]=await Promise.all([page.waitForEvent('download'),page.click('#download')]);
    source=fs.readFileSync(await download.path(),'utf8');
    await download.delete();
    assert.deepEqual(JSON.parse(record(source)).plan.items,[legacyTask,{...legacyNode,follow:false,critical:true}]);
    await page.goto(url);await page.click('.point[data-key=n]');
    assert.equal(await page.isChecked('#follow'),false);
    assert.equal(await page.isChecked('#critical'),true);
    await esc();
    await checkPendingWrite(ctx);
    await checkReadback(ctx);
    assert.deepEqual(errors,[]);
    console.log(channel,'通过列宽与排序、密集排期、草稿保护、拖动、撤销、旧字段保留、异步保存与写后核对检查');
  } finally {
    await browser.close();
  }
}

async function viewLegacyItems(page) {
  await page.click('.tag.t');
  await page.click('#edit button[type=submit]');
  await page.click('.point[data-key=n]');
  await page.uncheck('#follow');await page.check('#follow');
  await page.fill('#note','暂填');await page.fill('#note','');
  await page.mouse.click(2,2);
  assert.ok(await page.isHidden('#pop'));
}

async function checkPendingWrite(ctx) {
  const page = await ctx.newPage();
  await page.addInitScript(source=>{
    window.disk=source;
    window.showOpenFilePicker=async()=>[{
      name:'index.html',
      queryPermission:async()=>'granted',
      getFile:async()=>new Blob([window.disk]),
      createWritable:async()=>({
        async write(data){
          if(window.disk===source)await new Promise(resolve=>window.resumeWrite=resolve);
          this.text=data;
        },
        async close(){window.disk=this.text}
      })
    }];
  },html);
  await page.goto(pathToFileURL(entry).href);
  await page.click('#storage');
  const saved = () => page.waitForFunction(()=>document.querySelector('#storage').textContent==='已保存');
  await saved();
  await page.locator('.name').first().dblclick();
  await page.fill('.editname','写入中');
  await page.press('.editname','Enter');
  await page.waitForFunction(()=>!!window.resumeWrite);
  await page.keyboard.press('Control+z');
  assert.equal(await guarded(page),true);
  await page.evaluate(()=>window.resumeWrite());
  await saved();
  const disk = JSON.parse(record(await page.evaluate(()=>window.disk)));
  assert.deepEqual(disk.plan.projects,JSON.parse(raw).plan.projects);
  assert.equal(await guarded(page),false);
  await page.click('#storage');
  await page.click('[data-act=disconnect]');
  await page.waitForFunction(()=>document.querySelector('#storage').textContent==='关联原文件');
}

// close 已提交，随后回读失败。记录真实写入次数，避免只靠界面提示判断重试成功。
async function checkReadback(ctx) {
  const page = await ctx.newPage();
  const data = JSON.parse(raw);
  Object.assign(data.plan,{items:legacyItems,view:{start,span:30,months:0}});
  const initialData = JSON.stringify(data);
  await page.addInitScript(({source,initialData})=>{
    document.addEventListener('DOMContentLoaded',()=>{
      document.getElementById('plan-data').textContent=initialData;
    },{once:true,capture:true});
    window.disk=source;
    window.writes=window.picks=window.failReads=0;
    const handle={
      name:'index.html',
      queryPermission:async()=>'granted',
      getFile:async()=>{
        if(window.failReads>0){window.failReads--;throw new DOMException('暂时无法读取','NotReadableError')}
        return new Blob([window.disk]);
      },
      createWritable:async()=>({
        async write(text){this.text=text},
        async close(){
          window.disk=this.text;
          if(++window.writes===1)window.failReads=1;
        }
      })
    };
    window.showOpenFilePicker=async()=>{window.picks++;return [handle]};
  },{source:html.replace(raw,()=>initialData),initialData});
  const status = () => page.innerText('#storage');
  const retry = async () => {
    await page.click('#storage');
    assert.ok(await page.isVisible('[data-act=copy]'));
    assert.ok(await page.isHidden('[data-act=relink]'));
    assert.ok(await page.isVisible('[data-act=retry]:focus'));
    await page.keyboard.press('Enter');
    await page.waitForSelector('#storage:enabled');
  };
  async function rename(name) {
    await page.locator('.name').first().dblclick();
    await page.fill('.editname',name);
    await page.press('.editname','Enter');
  }
  for(const mode of ['same','edit','undo','external']){
    await page.goto(pathToFileURL(entry).href);
    await page.click('#storage');
    await page.waitForFunction(()=>document.getElementById('storage').textContent==='已保存');
    await rename('写入 A');
    await page.waitForFunction(()=>document.getElementById('storage').textContent.includes('重试'));
    assert.match(await status(),/未保存.*重试核对/);
    assert.equal(await guarded(page),true);
    const initial=await page.evaluate(()=>window.disk);
    assert.equal(JSON.parse(record(initial)).plan.projects[0].name,'写入 A');
    if(mode==='edit')await rename('写入 B');
    if(mode==='undo')await page.keyboard.press('Control+z');
    if(mode==='external'){
      await rename('页面保留的 B');
      await page.evaluate(()=>window.disk+='<!-- 外部修改 -->');
    }
    if(mode==='same'){
      await viewLegacyItems(page);
      assert.match(await status(),/重试核对/);
      await page.evaluate(()=>window.failReads=1);
      await retry();
      assert.match(await status(),/重试/);
      assert.equal(await guarded(page),true);
    }
    assert.equal(await guarded(page),true);
    assert.equal(await page.evaluate(()=>window.writes),1);
    await retry();
    const {disk,writes,picks}=await page.evaluate(()=>({disk:window.disk,writes:window.writes,picks:window.picks}));
    assert.equal(picks,1,'核对同一文件，无须重新选择');
    if(mode==='external'){
      assert.match(await status(),/文件冲突/);
      assert.equal(disk,initial+'<!-- 外部修改 -->');
      assert.equal(writes,1);
      assert.equal(await guarded(page),true);
      await page.click('#storage');
      assert.ok(await page.isVisible('[data-act=copy]'));
      assert.ok(await page.isHidden('[data-act=retry]'));
      const [download]=await Promise.all([page.waitForEvent('download'),page.click('[data-act=copy]')]);
      const copy=JSON.parse(record(fs.readFileSync(await download.path(),'utf8')));
      await download.delete();
      assert.equal(copy.plan.projects[0].name,'页面保留的 B');
      assert.notEqual(copy.id,JSON.parse(raw).id);
      assert.equal(await page.evaluate(()=>window.disk),disk);
      assert.equal(await guarded(page),true);
      continue;
    }
    assert.equal(await status(),'已保存',mode);
    assert.equal(await guarded(page),false);
    const data=JSON.parse(record(disk));
    assert.equal(data.plan.projects[0].name,mode==='edit'?'写入 B':mode==='undo'?'项目一':'写入 A');
    assert.equal(writes,mode==='same'?1:2);
    assert.equal(data.version,writes);
    if(mode==='same')assert.equal(disk,initial);
    if(mode==='undo'){
      // 先改名再撤销已有两次写入。再次查看不能触发第三次写入或清除重做。
      await viewLegacyItems(page);
      assert.equal(await status(),'已保存');
      assert.equal(await guarded(page),false);
      assert.ok(await page.isDisabled('#undo')&&await page.isEnabled('#redo'));
      assert.equal(await page.evaluate(()=>window.writes),2);
      assert.equal(await page.evaluate(()=>window.disk),disk);

      await page.click('.tag.t');await page.fill('#title','新标题');await page.press('#title','Enter');
      await page.click('.point[data-key=n]');await page.selectOption('#progress','进行中');
      await page.click('#edit button[type=submit]');
      await page.waitForFunction(()=>document.getElementById('storage').textContent==='已保存');
      const saved = JSON.parse(record(await page.evaluate(()=>window.disk)));
      assert.deepEqual(saved.plan.items,[{...legacyTask,title:'新标题'},{...legacyNode,status:'进行中'}]);
    }
  }
  await page.close();
}

(async()=>{
  for(const channel of process.argv.length>2?process.argv.slice(2):['chrome','msedge'])await test(channel);
})().catch(error=>{console.error(error);process.exitCode=1});
