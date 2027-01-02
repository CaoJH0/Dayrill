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
const sampleTask = task(1,8,18);
delete sampleTask.note;
const sampleChild = {id:'n',p:'p1',a:start+10,b:start+10,parent:'t1',title:'试灯',status:'未开始',critical:false};
const sampleItems = [sampleTask,sampleChild];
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

    const node = {id:'n',p:'p1',a:start+10,b:start+10,parent:'t1',title:'试灯',status:'未开始',note:'',follow:true};
    const nodes = dense.map(t=>({...node,id:'n'+t.id,parent:t.id,a:t.a,b:t.a}));
    await load([...dense,...nodes]);
    const pins = await checkStack(page.locator('.point'),nodes);
    await page.locator('.point.group').first().click();
    assert.deepEqual(await page.locator('#pop .owner').allTextContents(),dense.slice(0,pins[0].ids.length).map(o=>o.title));
    await esc();

    await load([task(1,8,18),node,{...node,id:'fixed',a:start+15,b:start+15,follow:false}],30);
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

    // 备注和跟随标记可选。先看后改，关闭未编辑的卡片不能改变脏状态。
    await load(sampleItems,30);
    await viewSampleItems(page);
    assert.ok(await page.isDisabled('#undo'));
    assert.doesNotMatch(await page.innerText('#storage'),/未保存/);
    assert.equal(await guarded(page),false);
    await page.click('.tag.t');await page.fill('#title','修改任务名');await page.press('#title','Enter');
    await viewSampleItems(page);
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
    assert.deepEqual(JSON.parse(record(source)).plan.items,[sampleTask,{...sampleChild,follow:false,critical:true}]);
    await page.goto(url);await page.click('.point[data-key=n]');
    assert.equal(await page.isChecked('#follow'),false);
    assert.equal(await page.isChecked('#critical'),true);
    await esc();
    await checkPendingWrite(ctx);
    await checkReadback(ctx);
    await checkReadback(ctx,true);
    await checkFirstOpen(ctx);
    await checkTemplateImport(ctx);
    await checkSavedCopy(ctx);
    await checkManualDownload(ctx);
    assert.deepEqual(errors,[]);
    console.log(channel,'通过模板导入与保存目标隔离、首次选择、只读、另存和恢复授权、列宽与排序、密集排期、草稿保护、拖动、撤销、可选字段保留、异步保存与写后核对检查');
  } finally {
    await browser.close();
  }
}

async function viewSampleItems(page) {
  await page.click('.tag.t');
  await page.click('#edit button[type=submit]');
  await page.click('.point[data-key=n]');
  await page.uncheck('#follow');await page.check('#follow');
  await page.fill('#note','暂填');await page.fill('#note','');
  await page.mouse.click(2,2);
  assert.ok(await page.isHidden('#pop'));
}

// 模拟授权结果，拖入的是浏览器可读取的真实文件。不请求系统写权限，也不写仓库里的文件。
async function checkFirstOpen(ctx){
  const p=await ctx.newPage(),url=pathToFileURL(entry).href;
  const cdp=await ctx.newCDPSession(p);
  await p.addInitScript(()=>{
    window.picks=window.requests=0;
    window.showOpenFilePicker=async()=>{picks++;throw new DOMException('取消','AbortError')};
    FileSystemHandle.prototype.queryPermission=async()=>sessionStorage.testPermission||'prompt';
    FileSystemHandle.prototype.requestPermission=async()=>{requests++;return sessionStorage.testRequest||'denied'};
    FileSystemFileHandle.prototype.createWritable=()=>{throw Error('仅关联不能写文件')};
  });
  const waitStatus=label=>p.waitForFunction(s=>document.getElementById('storage').innerText.trim()===s,label);
  const waitOpen=()=>p.waitForSelector('#saveChoice[open]');
  const feedback=()=>p.innerText('#saveFeedback');
  const drop=async files=>{
    const {x,y}=await p.locator('#saveOriginal').boundingBox();
    for(const type of ['dragEnter','dragOver','drop'])await cdp.send('Input.dispatchDragEvent',{
      type,x:x+30,y:y+20,data:{items:[],files,dragOperationsMask:1}
    });
    await p.waitForSelector('#storage:enabled');
  };
  await p.goto(url);await waitOpen();
  assert.equal(await p.evaluate(()=>picks+requests),0);
  await p.click('#saveOriginal');assert.match(await feedback(),/取消/);
  await drop([entry,entry]);assert.match(await feedback(),/一个 HTML/);
  await drop([__dirname]);assert.match(await feedback(),/文件夹/);
  await drop([__filename]);assert.match(await feedback(),/选错/);
  assert.equal(await p.evaluate(()=>requests),0);
  await drop([entry]);assert.match(await feedback(),/未获得写入权限/);
  assert.equal(await p.evaluate(()=>requests),1);
  await p.keyboard.press('Escape');await waitStatus('只读');
  await p.reload();await waitOpen();
  await p.click('#readOnly');await waitStatus('只读');
  await p.reload();await waitStatus('只读');
  assert.ok(await p.isHidden('#saveChoice'));
  await p.click('#storage');await waitOpen();
  await p.evaluate(()=>sessionStorage.testRequest='granted');
  await drop([entry]);await waitStatus('已保存');
  await p.reload();await waitStatus('恢复自动保存');
  assert.equal(await p.evaluate(()=>picks+requests),0);
  assert.ok(await p.isHidden('#saveChoice')&&await p.isHidden('#new'));
  await p.click('#storage');await waitStatus('已保存');
  assert.deepEqual(await p.evaluate(()=>[picks,requests]),[0,1]);
  // 从只读导入卡片恢复同一文件的权限，也不应要求重新选取。
  await p.reload();await waitStatus('恢复自动保存');
  await p.click('#importPlan');await p.click('#importSave');
  assert.match(await p.innerText('#saveOriginal'),/恢复写入权限/);
  await p.click('#saveOriginal');await waitStatus('已保存');
  await p.waitForSelector('#importApply:visible');
  assert.equal(await p.innerText('#importTarget'),'index.html');
  assert.deepEqual(await p.evaluate(()=>[picks,requests]),[0,1]);
  await p.keyboard.press('Escape');
  await p.evaluate(()=>sessionStorage.testPermission='granted');
  await p.reload();await waitStatus('已保存');
  assert.ok(await p.isHidden('#saveChoice'));
  assert.equal(await p.evaluate(()=>picks+requests),0);
  // 浏览器记住了句柄，但页面排期已不同，应退回选择框，不能显示「已保存」。
  await p.addInitScript(()=>{
    document.addEventListener('DOMContentLoaded',()=>{
      if(!sessionStorage.mismatch)return;
      const block=document.getElementById('plan-data'),data=JSON.parse(block.textContent);
      data.plan.projects[0].name='另一个同名文件';block.textContent=JSON.stringify(data);
    },{once:true,capture:true});
  });
  await p.evaluate(()=>sessionStorage.mismatch='yes');await p.reload();await waitOpen();
  assert.match(await feedback(),/不一致/);
  assert.equal(await p.evaluate(()=>picks+requests),0);
  await p.evaluate(()=>delete sessionStorage.mismatch);await p.reload();await waitStatus('已保存');
  await p.click('#storage');await p.click('[data-act=disconnect]');await waitStatus('只读');
  await p.close();
}

// 用不同的文件标识和版本号验证导入只取排期。所有选择器和磁盘均在浏览器内模拟。
async function checkTemplateImport(ctx){
  const projects=[{id:'p1',name:'舞台'},{id:'p2',name:'灯光'}];
  const plan={projects,items:sampleItems,view:{start,span:30,months:0}};
  const old=html.replace(raw,()=>JSON.stringify({...JSON.parse(raw),id:'source',version:87,plan}))
    .replace('<script id="gantt-js">','<script id="gantt-js">window.sourceProgramRan=true;');
  for(const mode of ['original','new','writeError','conflict']){
    const p=await ctx.newPage(),downloads=[];
    p.on('download',d=>downloads.push(d.suggestedFilename()));
    const target=mode==='new'?1:0;
    const source=html.replace(raw,()=>JSON.stringify({...JSON.parse(raw),id:'blank-'+mode,version:3}));
    await p.addInitScript(({source,initial,mode})=>{
      document.addEventListener('DOMContentLoaded',()=>{
        document.getElementById('plan-data').textContent=initial;
      },{once:true,capture:true});
      window.disks=[source,''];window.writes=[];window.picks=0;
      window.fail=mode==='writeError';
      const file=i=>({
        name:i?'春季排期.html':'index.html',
        async queryPermission(){return 'granted'},
        async getFile(){return new Blob([disks[i]])},
        async createWritable(){
          if(window.fail)throw new DOMException('文件被占用','NoModificationAllowedError');
          return {async write(text){this.text=text},async close(){writes.push(i);disks[i]=this.text}};
        }
      });
      window.showOpenFilePicker=async()=>{picks++;return [file(0)]};
      window.showSaveFilePicker=async()=>{picks++;return file(1)};
    },{source,initial:record(source),mode});
    const saved=()=>p.waitForFunction(()=>document.getElementById('storage').textContent.startsWith('已保存'));
    const disk=async()=>JSON.parse(record(await p.evaluate(i=>disks[i],target)));
    const preview=async()=>{
      await p.click('#importPlan');
      await p.setInputFiles('#importFile',{name:'来源排期.html',mimeType:'text/html',buffer:Buffer.from(old)});
      await p.waitForSelector('#importPreview');
    };
    await p.goto(pathToFileURL(entry).href);
    if(mode==='new'){
      await p.click('#closeChoice');await preview();
      assert.ok(await p.isHidden('#importApply')&&await p.isDisabled('#importApply'));
      await p.locator('#importProjects summary').first().click();
      await p.click('#importSave');await p.keyboard.press('Escape');
      assert.ok(await p.isVisible('#importPreview')&&await p.isHidden('#importApply'));
      await p.click('#importSave');await p.click('#saveNew');await saved();
      await p.waitForSelector('#importApply:enabled');
      assert.ok(await p.isVisible('#importProjects article'));
      assert.equal(await p.innerText('#importTarget'),'春季排期.html');
    }else{
      await p.click('#saveOriginal');await saved();await preview();
      assert.equal(await p.innerText('#importTarget'),'index.html');
      await p.keyboard.press('Escape');await preview();
    }
    const blank=await disk(),baseWrites=target?[1]:[];
    assert.equal(blank.plan.items.length,0);
    assert.deepEqual(await p.evaluate(()=>writes),baseWrites);
    if(mode==='original'){
      const v1=old.replace('VerticalGantt/2','VerticalGantt/1');
      await p.setInputFiles('#importFile',{name:'旧排期.html',mimeType:'text/html',buffer:Buffer.from(v1)});
      await p.waitForSelector('#importError:not(:empty)');
      assert.match(await p.innerText('#importError'),/v1\.x.*原版 HTML/);
      assert.equal(await p.innerText('#importTarget'),'index.html');
      assert.ok(await p.isDisabled('#importApply')&&await p.isDisabled('#undo'));
      assert.deepEqual(await disk(),blank);
      assert.deepEqual(await p.evaluate(()=>writes),[]);
      await p.keyboard.press('Escape');await preview();
    }
    const originalFile=await p.locator('#importFile').evaluateHandle(el=>el.files[0]);
    if(mode==='conflict')await p.evaluate(()=>disks[0]+='<!-- 外部更新 -->');
    await p.click('#importApply');
    assert.equal(await p.locator('.name').count(),2);
    assert.equal(await originalFile.evaluate(f=>f.text()),old);
    assert.deepEqual(downloads,[]);
    if(mode==='conflict'||mode==='writeError'){
      await p.waitForFunction(()=>document.getElementById('storage').textContent.includes('未保存'));
      assert.ok(await guarded(p));
      assert.deepEqual(await p.evaluate(()=>writes),[]);
      if(mode==='conflict'){
        assert.match(await p.innerText('#storage'),/冲突/);
        assert.equal(await p.evaluate(()=>disks[0]),source+'<!-- 外部更新 -->');
        const [backup]=await Promise.all([p.waitForEvent('download'),p.click('#download')]);
        assert.deepEqual(JSON.parse(record(fs.readFileSync(await backup.path(),'utf8'))).plan,plan);
        await backup.delete();await p.close();continue;
      }
      await p.evaluate(()=>window.fail=false);
      await p.click('#storage');await p.click('[data-act=retry]');
    }
    await saved();
    const loaded=await disk();
    assert.equal(loaded.id,blank.id);assert.equal(loaded.version,blank.version+1);
    assert.deepEqual(loaded.plan,plan);
    assert.ok(!await p.evaluate(i=>disks[i].includes('window.sourceProgramRan=true'),target));
    await p.click('#undo');await saved();assert.deepEqual((await disk()).plan.projects,blank.plan.projects);
    await p.click('#redo');await saved();assert.deepEqual((await disk()).plan,plan);
    await p.click('.point[data-key=n]');await p.fill('#title','再次试灯');await p.press('#title','Enter');await saved();
    assert.equal((await disk()).plan.items[1].title,'再次试灯');
    assert.deepEqual(await p.evaluate(()=>writes),[...baseWrites,target,target,target,target]);
    if(target)assert.equal(await p.evaluate(()=>disks[0]),source);
    assert.deepEqual(downloads,[]);assert.equal(await p.evaluate(()=>picks),1);
    assert.equal(await guarded(p),false);await p.close();
  }
}

async function checkSavedCopy(ctx){
  const page=await ctx.newPage();
  const data=JSON.parse(raw);
  data.plan.items=sampleItems;data.plan.view={start,span:30,months:0};
  const initial=JSON.stringify(data),source=html.replace(raw,()=>initial);
  const v1=source.replace('VerticalGantt/2','VerticalGantt/1');
  await page.addInitScript(({source,initial})=>{
    document.addEventListener('DOMContentLoaded',()=>{
      document.getElementById('plan-data').textContent=initial;
    },{once:true,capture:true});
    window.original=source;window.disk='';window.writes=0;
    window.showOpenFilePicker=async()=>[{
      name:'index.html',
      async getFile(){return new Blob([window.disk])},
      async queryPermission(){throw Error('不应请求写入 v1 排期')},
      async createWritable(){throw Error('禁止写入 v1 排期')}
    }];
    window.showSaveFilePicker=async options=>{
      window.suggested=options.suggestedName;
      if(window.mode==='cancel')throw new DOMException('取消','AbortError');
      const key=window.mode==='same'?'original':'disk';
      return {
        name:key==='original'?'index.html':'春季排期.html',
        async queryPermission(){return 'granted'},
        async getFile(){return new Blob([window[key]])},
        async createWritable(){return {
          async write(text){if(window.mode==='failed')throw Error('写入失败');this.text=text},
          async close(){window[key]=this.text;window.writes++;if(window.mode==='readback')window[key]+='!'}
        }}
      };
    };
  },{source,initial});
  const saved=()=>page.waitForFunction(()=>document.getElementById('storage').textContent.startsWith('已保存'));
  const disk=async()=>JSON.parse(record(await page.evaluate(()=>window.disk)));
  await page.goto(pathToFileURL(entry).href);
  await page.click('#closeChoice');
  await page.waitForSelector('#saveChoice',{state:'hidden'});
  await checkReadOnly(page);
  await page.click('#storage');
  await page.evaluate(v1=>window.disk=v1,v1);
  for(const selector of ['#saveOriginal','#saveNew']){
    await page.click(selector);
    await page.waitForSelector(selector+':enabled');
    assert.match(await page.innerText('#saveFeedback'),/v1\.x.*原版 HTML/);
    assert.equal(await page.evaluate(()=>window.disk),v1);
    assert.equal(await page.evaluate(()=>window.writes),0);
    assert.ok(await page.isVisible('#saveChoice')&&await page.isHidden('#new'));
  }
  for(const [mode,pattern] of [['cancel',/取消/],['same',/不同/],['occupied',/已有内容/],['failed',/写入失败/],['readback',/未能核对/]]){
    await page.evaluate(mode=>{window.mode=mode;window.disk=mode==='occupied'?'已有内容':''},mode);
    await page.click('#saveNew');await page.waitForSelector('#saveNew:enabled');
    assert.match(await page.innerText('#saveFeedback'),pattern);
    assert.ok(await page.isVisible('#saveChoice')&&await page.isHidden('#new'));
    assert.equal(await page.evaluate(()=>window.writes),mode==='readback'?1:0);
    assert.equal(await page.evaluate(()=>window.original),source);
  }
  await page.evaluate(()=>{window.mode='ok';window.disk=''});
  await page.click('#saveNew');await saved();
  assert.equal(await page.evaluate(()=>window.suggested),'index-副本.html');
  assert.match(await page.innerText('#storage'),/春季排期.html/);
  const first=await disk();
  assert.equal(first.format,'VerticalGantt/2');
  assert.notEqual(first.id,data.id);
  assert.deepEqual(first.plan,data.plan);
  await page.locator('.name').first().dblclick();await page.fill('.editname','新项目');await page.press('.editname','Enter');await saved();
  await page.locator('.period[data-key=t1]').click({modifiers:['Shift'],position:{x:8,y:18}});
  await page.fill('#title','新增子任务');await page.press('#title','Enter');await saved();
  const edited=await disk();
  assert.equal(edited.format,'VerticalGantt/2');
  assert.equal(edited.plan.items.at(-1).parent,'t1');
  assert.equal(edited.plan.items.at(-1).b,edited.plan.items.at(-1).a);
  assert.equal(edited.plan.projects[0].name,'新项目');
  await page.keyboard.press('Control+z');await saved();assert.deepEqual((await disk()).plan.items,sampleItems);
  await page.keyboard.press('Control+Shift+z');await saved();assert.deepEqual((await disk()).plan,edited.plan);
  assert.equal((await disk()).id,first.id);
  const snapshot=await page.evaluate(()=>window.disk);
  const [download]=await Promise.all([page.waitForEvent('download'),page.click('#download')]);
  const backup=JSON.parse(record(fs.readFileSync(await download.path(),'utf8')));await download.delete();
  assert.equal(backup.format,'VerticalGantt/2');
  assert.deepEqual(backup.plan,edited.plan);assert.notEqual(backup.id,first.id);
  assert.equal(await page.evaluate(()=>window.disk),snapshot);
  // 在另一个页面直接打开新文件，检查干净模板、排期及版本标识。
  const copy=await ctx.newPage();
  await copy.route('https://copy.test/',r=>r.fulfill({contentType:'text/html;charset=utf-8',body:snapshot}));
  await copy.goto('https://copy.test/');
  assert.deepEqual(JSON.parse(await copy.textContent('#plan-data')).plan,edited.plan);
  assert.equal(await copy.locator('.name span').first().textContent(),'新项目');
  assert.equal(await copy.locator('#saveChoice[open],#pop:not([hidden])').count(),0);
  await copy.close();
  await page.evaluate(()=>window.disk+='<!-- 外部改动 -->');
  await page.keyboard.press('Control+z');
  await page.waitForFunction(()=>document.getElementById('storage').innerText.includes('文件冲突'));
  assert.equal(await page.evaluate(()=>window.disk),snapshot+'<!-- 外部改动 -->');
  assert.equal(await page.evaluate(()=>window.original),source);
  assert.ok(await guarded(page));
  page.once('dialog',d=>d.accept());
  await page.reload();
  await page.waitForFunction(()=>document.getElementById('storage').textContent==='只读');
  assert.ok(await page.isHidden('#saveChoice'));
  assert.equal(await page.locator('.name span').first().textContent(),data.plan.projects[0].name);
  assert.equal(await page.evaluate(()=>window.writes),0);
  await page.close();
}

async function checkReadOnly(page){
  const line=page.locator('.period[data-key=t1]'),head=page.locator('.name').first();
  assert.ok(await page.isHidden('#new')&&await page.isDisabled('#project'));
  await head.dblclick();await head.press('F2');await head.press('Alt+ArrowRight');
  assert.equal(await page.locator('.editname').count(),0);
  await line.hover();assert.ok(await page.isHidden('#quickNode'));
  await line.press('Control+d');await line.press('Enter');
  assert.match(await page.innerText('#pop'),/只读/);
  assert.equal(await page.locator('#pop form,#pop [data-act=duplicate],#pop [data-act=subtask]').count(),0);
  await page.click('[data-open=n]');assert.match(await page.innerText('#pop'),/子任务/);
  await page.keyboard.press('Escape');
  const r=await line.boundingBox();
  await page.mouse.move(r.x+8,r.y+15);await page.mouse.down();await page.mouse.move(r.x+8,r.y+70);await page.mouse.up();
  await page.keyboard.press('Escape');await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+k');await page.fill('#searchInput','任务');await page.keyboard.press('Escape');
  await page.click('#filter');await page.click('#filterOptions [data-act=critical]');await page.click('#clearFilter');
  await page.click('#exportPlan');await page.waitForSelector('#sharePanel');
  for(const selector of ['#sharePng','#sharePdf']){
    const [download]=await Promise.all([page.waitForEvent('download'),page.click(selector)]);
    assert.ok(fs.statSync(await download.path()).size>100);await download.delete();
  }
  await page.keyboard.press('Escape');
  await page.click('#more');await page.click('#less');
  assert.ok(await page.isDisabled('#undo')&&await page.isDisabled('#redo'));
  assert.equal(await guarded(page),false);assert.equal(await page.evaluate(()=>window.writes),0);
}

async function checkManualDownload(ctx){
  const p=await ctx.newPage();
  await p.addInitScript(()=>{
    window.showOpenFilePicker=window.showSaveFilePicker=undefined;
    // 独立的排期标识，避免复用上一个用例中保存的只读选择。
    document.addEventListener('DOMContentLoaded',()=>{
      const block=document.getElementById('plan-data'),data=JSON.parse(block.textContent);
      data.id='manual-download';block.textContent=JSON.stringify(data);
    },{once:true,capture:true});
  });
  await p.goto(pathToFileURL(entry).href);await p.waitForSelector('#saveManual');
  assert.ok(await p.isHidden('#saveOriginal')&&await p.isHidden('#saveNew'));
  await p.click('#saveManual');await p.click('#new');await p.fill('#title','离线测试');
  await p.press('#title','Enter');assert.ok(await guarded(p));
  const [file]=await Promise.all([p.waitForEvent('download'),p.click('#storage')]);
  const backup=JSON.parse(record(fs.readFileSync(await file.path(),'utf8')));await file.delete();
  assert.equal(backup.plan.items[0].title,'离线测试');
  assert.match(await p.innerText('#storage'),/未保存/);
  await p.close();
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
  await page.click('#saveOriginal');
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
  await page.waitForFunction(()=>document.querySelector('#storage').textContent==='只读');
}

// close 已提交，随后回读失败。记录真实写入次数，避免只靠界面提示判断重试成功。
async function checkReadback(ctx,limit=false) {
  const page = await ctx.newPage();
  const data = JSON.parse(raw);
  if(limit)data.version=Number.MAX_SAFE_INTEGER-1;
  Object.assign(data.plan,{items:sampleItems,view:{start,span:30,months:0}});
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
  for(const mode of limit?['limit']:['same','edit','undo','external']){
    await page.goto(pathToFileURL(entry).href);
    await page.click('#saveOriginal');
    await page.waitForFunction(()=>document.getElementById('storage').textContent==='已保存');
    await rename('写入 A');
    await page.waitForFunction(()=>document.getElementById('storage').textContent.includes('重试'));
    assert.match(await status(),/未保存.*重试核对/);
    assert.equal(await guarded(page),true);
    const initial=await page.evaluate(()=>window.disk);
    assert.equal(JSON.parse(record(initial)).plan.projects[0].name,'写入 A');
    if(limit){
      assert.equal(JSON.parse(record(initial)).version,Number.MAX_SAFE_INTEGER);
      await retry();
      assert.equal(await status(),'已保存');
      await rename('保留在副本');
      await page.waitForSelector('#storage:enabled');
      assert.match(await page.getAttribute('#storage','title'),/版本号.*副本/);
      assert.equal(await page.evaluate(()=>window.writes),1);
      assert.equal(await page.evaluate(()=>window.disk),initial);
      assert.ok(await guarded(page));
      const [file]=await Promise.all([page.waitForEvent('download'),page.click('#download')]);
      const copy=JSON.parse(record(fs.readFileSync(await file.path(),'utf8')));
      await file.delete();
      assert.equal(copy.version,0);
      assert.equal(copy.plan.projects[0].name,'保留在副本');
      continue;
    }
    if(mode==='edit')await rename('写入 B');
    if(mode==='undo')await page.keyboard.press('Control+z');
    if(mode==='external'){
      await rename('页面保留的 B');
      await page.evaluate(()=>window.disk+='<!-- 外部修改 -->');
    }
    if(mode==='same'){
      await viewSampleItems(page);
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
      await viewSampleItems(page);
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
      assert.deepEqual(saved.plan.items,[{...sampleTask,title:'新标题'},{...sampleChild,status:'进行中'}]);
    }
  }
  await page.close();
}

(async()=>{
  for(const channel of process.argv.length>2?process.argv.slice(2):['chrome','msedge'])await test(channel);
})().catch(error=>{console.error(error);process.exitCode=1});
