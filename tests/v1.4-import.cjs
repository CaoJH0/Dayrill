// node tests/v1.4-import.cjs [chrome|msedge]。只使用内存中的虚构排期和浏览器临时下载。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const entry = require.resolve('../index.html');
const html = fs.readFileSync(entry,'utf8');
const record = text => JSON.parse(text.match(/<script id="plan-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
const start = Date.UTC(2027,4,1)/86400000;
const task = {id:'stage',p:'p1',title:'舞台 <布景> & "试灯"',status:'进行中',note:'预算 $& $1\n请保留 </script> 和 <b>原文</b> 🎪',a:start+2,b:start+6};
const fixed = {id:'fixed',p:'p1',title:'场地交接',status:'已完成',note:'工期外的节点',a:start+1,parent:'stage',follow:false,critical:true};
const follows = {id:'n',p:'p1',title:'联排',status:'未开始',note:'跟随移动',a:start+4,parent:'stage',follow:true};
const plan = {
  projects:[{id:'p1',name:'市集 & 演出'},{id:'p2',name:'宣传'}],
  items:[task,fixed,follows,{id:'poster',p:'p2',title:'海报',status:'已完成',a:start+7,note:'<img src="https://legacy.test/note.png">'}],
  view:{start,span:14,months:0}
};
const file = {format:'VerticalGantt/1',id:'old-plan',version:9,savedAt:'2027-01-01T00:00:00Z',plan};
const block = data => '<script id="plan-data" type="application/json">'+JSON.stringify(data).replace(/</g,'\\u003c')+'</script>';
const legacyShell = '<!doctype html><title>旧程序</title><script>window.legacyRan=true</script>'+
  '<img src="https://legacy.test/old.png"><link rel="stylesheet" href="https://legacy.test/old.css">';
const legacy = legacyShell+block(file);
const badView = structuredClone(file);
badView.plan.view.span=0;
delete badView.plan.items[2].note; // 旧排期允许省略空备注，修复视图时不应补写字段。
const repaired = {...badView.plan,view:null};

// 直接打开和选择旧文件共用异常样例。混合损坏时须先报告排期错误。
function invalidPlan(change,where) {
  const copy=structuredClone(file);
  change(copy.plan);
  return [block(copy),where];
}
const invalid = [
  ['',/数据块|排期数据/],[block(file)+block(file),/多个|重复/],
  [block(file).replace('application/json','text/plain'),/类型/],
  [block(file).replace('{',''),/解析/],[block({...file,format:'VerticalGantt/2'}),/格式/],
  [block({...file,id:'  '}),/标识/],[block({...file,version:-1}),/版本号/],
  [block({...file,savedAt:'invalid'}),/保存时间/],
  invalidPlan(q=>q.projects=[],/项目/),invalidPlan(q=>q.items=null,/安排/),
  invalidPlan(q=>q.projects[1].id='p1',/第 2 个项目/),
  invalidPlan(q=>q.items[2].id='fixed',/第 3 项安排/),
  invalidPlan(q=>q.items[2].id='bad,id',/第 3 项安排/),
  invalidPlan(q=>q.items[0].p='unknown',/第 1 项安排/),
  invalidPlan(q=>q.items[0].b=start,/第 1 项安排/),
  invalidPlan(q=>q.items[0].a+=.5,/第 1 项安排/),
  invalidPlan(q=>q.items[1].a=Date.UTC(10000,0,1)/86400000,/第 2 项安排/),
  invalidPlan(q=>q.items[0].status='未知',/第 1 项安排/),
  invalidPlan(q=>q.items[1].parent='missing',/第 2 项安排/),
  invalidPlan(q=>q.items[1].p='p2',/第 2 项安排/),
  invalidPlan(q=>q.items[1].parent='n',/第 2 项安排/),
  invalidPlan(q=>q.items[0].parent='n',/第 1 项安排/),
  invalidPlan(q=>q.items[1].follow='false',/第 2 项安排/),
  invalidPlan(q=>q.items[1].critical=1,/第 2 项安排/),
  invalidPlan(q=>{q.view.span=0;q.items[1].p='p2'},/第 2 项安排/)
];

async function checkDirect(ctx,repair) {
  // 从真实 file:// 入口加载，只在启动前替换内存里的数据块，观察是否尝试恢复关联。
  const local = await ctx.newPage();
  // 旧文件的属性顺序可能不同，修复副本仍应生成标准数据块。
  const broken=block(badView).replace('id="plan-data" type="application/json"','type="application/json" id="plan-data"');
  const cases = [...invalid,[broken,/视图/]];
  let downloads=0;
  local.on('download',()=>downloads++);
  await local.addInitScript(blocks=>{
    window.accesses=[];
    window.showOpenFilePicker=async()=>{window.accesses.push('picker');return []};
    const open=indexedDB.open.bind(indexedDB);
    indexedDB.open=(name,...args)=>{window.accesses.push(name);return open(name,...args)};
    document.addEventListener('DOMContentLoaded',()=>{
      document.getElementById('plan-data').outerHTML=blocks[Number(location.search.slice(1))];
    },{once:true,capture:true});
  },[block(file),...cases.map(([body])=>body)]);
  const load = i=>local.goto(pathToFileURL(entry).href+'?'+i);
  const accesses = ()=>local.evaluate(()=>window.accesses);
  const source = ()=>local.locator('[id="plan-data"]').evaluateAll(els=>els.map(el=>el.outerHTML).join(''));
  await load(0);
  assert.equal(await local.locator('.lane').count(),plan.projects.length);
  assert.ok(await local.isVisible('.point[data-key="fixed"]'));
  assert.deepEqual(await accesses(),['VerticalGanttLinks']);
  for(const [i,[body,reason]] of cases.entries()){
    await load(i+1);
    assert.deepEqual(await accesses(),[],String(reason));
    assert.equal(await source(),body);
    assert.ok(await local.isHidden('main'));
    assert.ok(await local.isVisible('#startupError'));
    assert.match(await local.innerText('#startupError'),reason);
    assert.equal(await local.isVisible('#repairConfirm'),i===cases.length-1);
  }
  assert.equal(downloads,0);
  await repair(local);
  assert.equal(downloads,1);
  assert.equal(await source(),broken);
  assert.deepEqual(await accesses(),[]);
  await local.close();
}

async function test(channel) {
  const browser = await chromium.launch({channel,headless:true});
  try {
    const ctx = await browser.newContext({offline:true});
    ctx.setDefaultTimeout(6000);
    const errors = [], requests = [], downloads = [];
    ctx.on('page',page=>{
      page.on('pageerror',e=>errors.push(e.message));
      page.on('download',d=>downloads.push(d.suggestedFilename()));
    });
    ctx.on('request',r=>{if(r.url().startsWith('https://legacy.test/'))requests.push(r.url())});
    const p = await ctx.newPage();
    const url = 'https://dayrill.test/';
    await p.route(url,r=>r.fulfill({contentType:'text/html;charset=utf-8',body:html}));
    await p.goto(url);
    async function download(button,page=p) {
      const [d] = await Promise.all([page.waitForEvent('download'),page.click(button)]);
      const body = fs.readFileSync(await d.path(),'utf8');
      await d.delete();
      return body;
    }
    const choose = text => p.setInputFiles('#importFile',{name:'旧排期.html',mimeType:'text/html',buffer:Buffer.from(text)});
    async function preview() {
      await choose(legacy);
      await p.waitForSelector('#importConfirm:enabled');
      assert.ok(await p.isVisible('#importPreview'));
    }
    async function unchanged() {
      assert.ok(await p.isEnabled('#undo')&&await p.isEnabled('#redo'));
      assert.match(await p.innerText('#storage'),/未保存/);
      assert.deepEqual(record(await download('#download')).plan,before);
    }
    async function reopen(body,expected,filename) {
      const data=record(body);
      assert.doesNotMatch(body,/legacyRan|legacy\.test\/old\./);
      assert.equal(downloads.at(-1),filename);
      assert.equal(data.format,file.format);
      assert.ok(data.id&&data.id!==file.id&&data.id!==record(html).id);
      assert.equal(data.version,0);
      assert.deepEqual(data.plan,expected);
      const copy=await ctx.newPage();
      await copy.route(url,r=>r.fulfill({contentType:'text/html;charset=utf-8',body}));
      await copy.goto(url);
      assert.ok((await copy.textContent('#gantt-js'))===(await p.textContent('#gantt-js')),'副本应使用当前版程序');
      assert.equal(await copy.evaluate(()=>Boolean(window.legacyRan)),false);
      assert.equal(await copy.locator('.lane').count(),expected.projects.length);
      return copy;
    }
    async function repair(page) {
      const copy=await reopen(await download('#repairConfirm',page),repaired,'Dayrill-修复副本.html');
      assert.equal(await copy.innerText('#span'),'3 个月');
      await copy.close();
    }

    // 两次编辑后撤销一次，导入、取消、校验失败均应保留当前排期和两个方向的历史。
    await p.click('#new');await p.fill('#title','当前排期的节点');await p.fill('#note','原始备注');await p.press('#title','Enter');
    await p.click('#project');await p.fill('#projectTitle','准备重做的项目');await p.press('#projectTitle','Enter');
    await p.keyboard.press('Control+z');
    const before = record(await download('#download')).plan;
    await p.click('#importPlan');
    assert.ok(await p.isDisabled('#importConfirm'));
    await preview();
    assert.match(await p.innerText('#importSummary'),/2.*项目.*1.*任务.*3.*节点/);
    const details = p.locator('#importProjects details').first();
    if(await details.getAttribute('open')===null)await details.locator('summary').click();
    const contents = await details.textContent();
    for(const value of [plan.projects[0].name,task.title,task.note,fixed.title,follows.title,'日期固定','跟随任务移动','关键节点'])
      assert.ok(contents.includes(value),value);
    assert.equal(await p.locator('#importPreview img,#importPreview script').count(),0);
    await p.keyboard.press('Escape');
    assert.equal(await p.isVisible('#pop'),false);
    assert.equal(downloads.length,1);
    await unchanged();

    // 每次先选有效文件，确认重新选择错误文件后不再能下载上一份预览。
    await p.click('#importPlan');
    for(const [body,reason] of [...invalid,[block(file).slice(0,-9),/不完整/]]){
      await preview();await choose(legacyShell+body);
      await p.waitForSelector('#importError:visible');
      assert.match(await p.innerText('#importError'),reason);
      assert.ok(await p.isDisabled('#importConfirm'));
      assert.equal(await p.isVisible('#importPreview'),false);
      assert.ok(await p.isHidden('#repairConfirm'));
    }
    await p.click('#pop .formfoot [data-act=cancel]');
    assert.equal(downloads.length,2);
    await unchanged();

    await p.click('#importPlan');
    await preview();
    const source = await p.locator('#importFile').evaluateHandle(el=>el.files[0]);
    const upgraded = await download('#importConfirm');
    assert.equal(await source.evaluate(file=>file.text()),legacy);
    assert.equal(await p.evaluate(()=>Boolean(window.legacyRan)),false);
    assert.equal(downloads.length,4);
    const copy = await reopen(upgraded,plan,'Dayrill-升级副本.html');
    await unchanged();

    // 视图异常须明确确认。取消和确认后都保留当前网页的排期与历史。
    const broken=legacyShell+block(badView);
    for(const cancel of [true,false]){
      const count=downloads.length;
      await p.click('#importPlan');await choose(broken);
      await p.waitForSelector('#repairConfirm:visible');
      assert.match(await p.innerText('#importError'),/视图/);
      assert.ok(await p.isHidden('#importPreview')&&await p.isDisabled('#importConfirm'));
      assert.equal(downloads.length,count);
      const original=await p.locator('#importFile').evaluateHandle(el=>el.files[0]);
      if(cancel)await p.keyboard.press('Escape');else await repair(p);
      assert.equal(downloads.length,count+(cancel?0:1));
      assert.equal(await original.evaluate(file=>file.text()),broken);
      await unchanged();
    }
    await p.keyboard.press('Control+Shift+z');
    assert.equal(await p.locator('.name').last().innerText(),'准备重做的项目');
    await p.keyboard.press('Control+z');await p.keyboard.press('Control+z');
    assert.ok(await p.isDisabled('#undo'));
    assert.doesNotMatch(await p.innerText('#storage'),/未保存/);

    // 核对升级副本的编辑字段及外部资源隔离。
    await copy.click('.point[data-key="fixed"]');
    assert.equal(await copy.isChecked('#follow'),false);
    assert.equal(await copy.isChecked('#critical'),true);
    await copy.keyboard.press('Escape');await copy.click('.point[data-key="n"]');
    assert.equal(await copy.isChecked('#follow'),true);
    await copy.keyboard.press('Escape');await copy.click('.tag[data-key="stage"]');
    assert.equal(await copy.inputValue('#note'),task.note);
    await checkDirect(ctx,repair);
    assert.deepEqual(requests,[]);
    assert.deepEqual(errors,[]);
    console.log(channel,'通过直接打开与导入校验、异常停止关联、原排期隔离、视图修复及升级副本重开检查');
  } finally {await browser.close()}
}
(async()=>{
  for(const channel of process.argv.length>2?process.argv.slice(2):['chrome','msedge'])await test(channel);
})().catch(error=>{console.error(error);process.exitCode=1});
