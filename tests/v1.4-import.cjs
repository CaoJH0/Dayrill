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
const fixed = {id:'fixed',p:'p1',title:'场地交接',status:'已完成',note:'工期外的节点',a:start+1,b:start+1,parent:'stage',follow:false,critical:true};
const follows = {id:'n',p:'p1',title:'联排',status:'未开始',note:'跟随移动',a:start+4,b:start+4,parent:'stage',follow:true};
const plan = {
  projects:[{id:'p1',name:'市集 & 演出'},{id:'p2',name:'宣传'}],
  items:[task,fixed,follows,{id:'poster',p:'p2',title:'海报',status:'已完成',a:start+7,b:start+7,note:'<img src="https://incoming.test/note.png">'}],
  view:{start,span:14,months:0}
};
const file = {format:'VerticalGantt/2',id:'source-plan',version:9,savedAt:'2027-01-01T00:00:00Z',plan};
const block = data => '<script id="plan-data" type="application/json">'+JSON.stringify(data).replace(/</g,'\\u003c')+'</script>';
const sourceShell = '<!doctype html><title>来源程序</title><script>window.sourceRan=true</script>'+
  '<img src="https://incoming.test/old.png"><link rel="stylesheet" href="https://incoming.test/old.css">';
const incoming = sourceShell+block(file);
const badView = structuredClone(file);
badView.plan.view.span=0;
delete badView.plan.items[2].note; // 允许省略空备注，修复视图时不应补写字段。
const repaired = {...badView.plan,view:null};

// 直接打开和导入文件共用异常样例。混合损坏时须先报告排期错误。
function invalidPlan(change,where) {
  const copy=structuredClone(file);
  change(copy.plan);
  return [block(copy),where];
}
const invalid = [
  ['',/数据块|排期数据/],[block(file)+block(file),/多个|重复/],
  [block(file).replace('application/json','text/plain'),/类型/],
  [block(file).replace('{',''),/解析/],[block({...file,format:'VerticalGantt/3'}),/格式/],
  [block({...file,format:'VerticalGantt/1',plan:{}}),/v1\.x.*原版 HTML/],
  [block({...file,id:'  '}),/标识/],[block({...file,version:-1}),/版本号/],
  [block({...file,version:Number.MAX_SAFE_INTEGER+1}),/版本号/],
  [block({...file,savedAt:'invalid'}),/保存时间/],
  invalidPlan(q=>q.projects=[],/项目/),invalidPlan(q=>q.items=null,/安排/),
  invalidPlan(q=>q.projects[1].id='p1',/第 2 个项目/),
  invalidPlan(q=>q.items[2].id='fixed',/第 3 项安排/),
  invalidPlan(q=>q.items[2].id='bad,id',/第 3 项安排/),
  invalidPlan(q=>q.items[0].p='unknown',/第 1 项安排/),
  invalidPlan(q=>q.items[0].b=start,/第 1 项安排/),
  invalidPlan(q=>delete q.items[2].b,/第 3 项安排/),
  invalidPlan(q=>q.items[0].critical=true,/里程碑/),
  invalidPlan(q=>{q.items[0].b=q.items[0].a;q.items[0].critical=true},/有子任务.*里程碑/),
  invalidPlan(q=>q.items[0].a+=.5,/第 1 项安排/),
  invalidPlan(q=>q.items[1].a=Date.UTC(10000,0,1)/86400000,/第 2 项安排/),
  invalidPlan(q=>q.items[0].status='未知',/第 1 项安排/),
  invalidPlan(q=>q.items[1].parent='missing',/第 2 项安排/),
  invalidPlan(q=>q.items[1].p='p2',/第 2 项安排/),
  invalidPlan(q=>q.items[1].parent='n',/第 2 项安排/),
  invalidPlan(q=>q.items[0].parent='n',/第 1 项安排/),
  invalidPlan(q=>q.items[0].parent='stage',/不能关联自身/),
  invalidPlan(q=>q.items.push({...task,id:'child',p:'p2',parent:'stage'}),/其他项目/),
  invalidPlan(q=>q.items.push({...task,id:'child',parent:'stage'},{...task,id:'grand',parent:'child'}),/多层/),
  invalidPlan(q=>{q.items[0].parent='child';q.items.push({...task,id:'child',parent:'stage'})},/循环/),
  invalidPlan(q=>q.items[1].follow='false',/第 2 项安排/),
  invalidPlan(q=>q.items[1].critical=1,/第 2 项安排/),
  invalidPlan(q=>{q.view.span=0;q.items[1].p='p2'},/第 2 项安排/)
];

async function checkDirect(ctx,repair) {
  // 从真实 file:// 入口加载，只在启动前替换内存里的数据块，观察是否尝试恢复关联。
  const local = await ctx.newPage();
  // 数据块的属性顺序可能不同，修复副本仍应生成标准数据块。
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
    ctx.on('request',r=>{if(r.url().startsWith('https://incoming.test/'))requests.push(r.url())});
    const p = await ctx.newPage();
    const url = 'https://dayrill.test/';
    await p.route(url,r=>r.fulfill({contentType:'text/html;charset=utf-8',body:html}));
    await p.goto(url);
    async function download(button,page=p) {
      const [d] = await Promise.all([page.waitForEvent('download'),page.click(button)]);
      const body = fs.readFileSync(await d.path(),'utf8');
      await d.delete();
      // 本页另存、升级和修复都要随单文件带走署名与许可，不能只留在仓库里。
      const head=body.slice(0,body.indexOf('</head>'));
      assert.match(head,/Copyright © 2026 CaoJH0/);
      assert.ok(head.includes('https://github.com/CaoJH0/Dayrill'));
      assert.ok(head.includes('SPDX-License-Identifier: CC-BY-NC-4.0'));
      assert.ok(head.includes('https://creativecommons.org/licenses/by-nc/4.0/'));
      return body;
    }
    const choose = text => p.setInputFiles('#importFile',{name:'排期.html',mimeType:'text/html',buffer:Buffer.from(text)});
    async function preview(text=incoming) {
      await choose(text);
      await p.waitForSelector('#importPreview');
    }
    async function unchanged() {
      assert.ok(await p.isEnabled('#undo')&&await p.isEnabled('#redo'));
      assert.match(await p.innerText('#storage'),/未保存/);
      assert.deepEqual(record(await download('#download')).plan,before);
    }
    async function reopen(body,expected,filename,origin=p) {
      const data=record(body);
      assert.doesNotMatch(body,/sourceRan|incoming\.test\/old\./);
      if(filename)assert.equal(downloads.at(-1),filename);
      assert.equal(data.format,file.format);
      assert.ok(data.id&&data.id!==file.id&&data.id!==record(html).id);
      assert.equal(data.version,0);
      assert.deepEqual(data.plan,expected);
      const copy=await ctx.newPage();
      await copy.route(url,r=>r.fulfill({contentType:'text/html;charset=utf-8',body}));
      await copy.goto(url);
      // 修复和下载的副本均须保留当前页面程序。
      assert.ok((await copy.textContent('#gantt-js'))===(await origin.textContent('#gantt-js')),'副本应使用当前版程序');
      assert.equal(await copy.evaluate(()=>Boolean(window.sourceRan)),false);
      assert.equal(await copy.locator('.lane').count(),expected.projects.length);
      return copy;
    }
    async function repair(page) {
      const copy=await reopen(await download('#repairConfirm',page),repaired,'Dayrill-修复副本.html',page);
      assert.equal(await copy.innerText('#span'),'3 个月');
      await copy.close();
    }

    // 两次编辑后撤销一次，导入、取消、校验失败均应保留当前排期和两个方向的历史。
    await p.click('#new');await p.fill('#title','当前排期的节点');await p.fill('#note','原始备注');await p.press('#title','Enter');
    await p.click('#project');await p.fill('#projectTitle','准备重做的项目');await p.press('#projectTitle','Enter');
    await p.keyboard.press('Control+z');
    const before = record(await download('#download')).plan;
    await p.click('#importPlan');
    assert.equal(await p.locator('#importConfirm,[data-act=upgrade]').count(),0);
    await preview();
    assert.ok(await p.isHidden('#importApply')&&await p.isDisabled('#importApply'));
    assert.match(await p.innerText('#importInfo'),/空白模板/);
    assert.match(await p.innerText('#importSummary'),/2.*项目.*4.*安排/);
    const details = p.locator('#importProjects details').first();
    const articles = details.locator('article');
    async function expandFirst() {
      assert.equal(await p.locator('#importProjects article').count(),0);
      await details.locator('summary').click();
      await articles.first().waitFor();
    }
    await expandFirst();
    const contents = await details.textContent();
    for(const value of [plan.projects[0].name,task.title,task.note,fixed.title,follows.title,'日期固定','跟随主任务移动','子任务','里程碑'])
      assert.ok(contents.includes(value),value);
    assert.equal(await p.locator('#importPreview img,#importPreview script').count(),0);
    await p.keyboard.press('Escape');
    assert.equal(await p.isVisible('#pop'),false);
    assert.equal(downloads.length,1);
    await unchanged();

    // 每次先选有效文件，确认换选错误文件后清空上一份预览。
    await p.click('#importPlan');
    for(const [body,reason] of [...invalid,[block(file).slice(0,-9),/不完整/]]){
      await preview();await choose(sourceShell+body);
      await p.waitForSelector('#importError:visible');
      assert.match(await p.innerText('#importError'),reason);
      assert.ok(await p.isDisabled('#importApply'));
      assert.equal(await p.isVisible('#importPreview'),false);
      assert.ok(await p.isHidden('#repairConfirm'));
    }
    await p.click('#pop .formfoot [data-act=cancel]');
    assert.equal(downloads.length,2);
    await unchanged();

    // 同一项目 5,000 条，初始不展开详情。折叠释放条目，其他项目仍可单独展开。
    const many = {...plan,items:Array.from({length:5000},(_,i)=>({...task,id:'t'+i,title:'布展'+i}))};
    await p.click('#importPlan');await preview(block({...file,plan:many}));
    await expandFirst();
    assert.equal(await articles.count(),100);
    assert.match(await details.innerText(),/1–100 \/ 5000/);
    await details.locator('summary').click();
    await articles.first().waitFor({state:'detached'});

    // 页边界的子任务归属第一页的主任务。仅翻动当前项目，确保备注与次序完整。
    const mixed = {...plan,items:[task,...Array.from({length:204},(_,i)=>({
      ...follows,id:'n'+i,a:start+10+i,b:start+10+i,title:'联排'+i,note:'第 '+(i+2)+' 项备注'
    })),plan.items.at(-1)]};
    const sample = block({...file,plan:mixed});
    await preview(sample);await expandFirst();
    const other = p.locator('#importProjects details').last();
    await other.locator('summary').click();
    await other.locator('article').waitFor();
    const prev = details.locator('[data-act=importPrev]'),next = details.locator('[data-act=importNext]');
    for(const [button,first,last] of [[null,1,100],[next,101,200],[next,201,205],[prev,101,200]]){
      if(button)await button.click();
      assert.ok((await details.innerText()).includes(first+'–'+last+' / 205'));
      assert.equal(await prev.isDisabled(),first===1);
      assert.equal(await next.isDisabled(),last===205);
      const slice=mixed.items.slice(first-1,last);
      assert.deepEqual(await articles.locator('.meta').allTextContents(),slice.map(o=>o.title));
      assert.deepEqual(await articles.locator('.memo').allTextContents(),slice.map(o=>o.note));
      const texts=await articles.allTextContents();
      assert.ok(texts.every((text,i)=>!slice[i].parent||text.includes('所属主任务　'+task.title)));
      assert.equal(await other.locator('.memo').textContent(),plan.items.at(-1).note);
    }
    // 最后一页存在非法关联时，完整校验仍须先于预览。重选后从第一页导出全部内容。
    const bad = structuredClone(mixed);
    bad.items[204].parent='missing';
    await choose(block({...file,plan:bad}));
    await p.waitForSelector('#importError:visible');
    assert.match(await p.innerText('#importError'),/第 205 项安排/);
    assert.ok(await p.isDisabled('#importApply')&&await p.isHidden('#importPreview'));
    await preview(sample);await expandFirst();
    assert.ok(await prev.isDisabled());
    await p.keyboard.press('Escape');
    await unchanged();

    // 视图异常须明确确认。取消和确认后都保留当前网页的排期与历史。
    const broken=sourceShell+block(badView);
    for(const cancel of [true,false]){
      const count=downloads.length;
      await p.click('#importPlan');await choose(broken);
      await p.waitForSelector('#repairConfirm:visible');
      assert.match(await p.innerText('#importError'),/视图/);
      assert.ok(await p.isHidden('#importPreview')&&await p.isDisabled('#importApply'));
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

    // 当前页已撤销至五个默认空项目。预览或换选失效文件不应破坏重做记录。
    await p.click('#importPlan');await preview(sample);
    assert.equal(await p.innerText('#importSource'),'排期.html');
    assert.match(await p.innerText('#importTarget'),/仅本页/);
    assert.equal(await p.innerText('#importApply'),'导入到本页');
    assert.ok(await p.isEnabled('#importApply'));
    await choose(block({...file,plan:bad}));
    await p.waitForSelector('#importError:visible');
    assert.match(await p.innerText('#importError'),/第 205 项安排/);
    assert.ok(await p.isHidden('#importPreview')&&await p.isDisabled('#importApply'));
    await p.keyboard.press('Escape');
    assert.ok(await p.isEnabled('#redo')&&await p.isDisabled('#undo'));

    // 已就绪时换选旧格式，原有项目、历史及保存目标保持不变，来源未被写入。
    await p.click('#importPlan');await preview(sample);
    const target=await p.innerText('#importTarget');
    const old=block({...file,format:'VerticalGantt/1'});
    await choose(old);await p.waitForSelector('#importError:not(:empty)');
    assert.match(await p.innerText('#importError'),/v1\.x.*原版 HTML/);
    assert.ok(await p.isDisabled('#importApply')&&await p.isHidden('#importPreview'));
    assert.equal(await p.innerText('#importTarget'),target);
    assert.equal(await p.locator('#importFile').evaluate(el=>el.files[0].text()),old);
    await p.keyboard.press('Escape');
    assert.ok(await p.isEnabled('#redo')&&await p.isDisabled('#undo'));
    assert.equal(await p.locator('.colhead').count(),5);

    // 只预览第一页，确认后所有项目及未展开的 105 项也必须存在。
    const count=downloads.length;
    await p.setViewportSize({width:320,height:660});
    await p.click('#importPlan');await preview(sample);await expandFirst();
    assert.equal(await articles.count(),100);
    assert.ok(await p.locator('#pop').evaluate(el=>el.scrollWidth<=el.clientWidth&&el.scrollHeight<=el.clientHeight+1));
    await p.click('#importApply');
    await p.setViewportSize({width:1280,height:720});
    assert.ok(await p.isHidden('#pop')&&await p.isDisabled('#redo'));
    assert.equal(await p.locator('.colhead').count(),2);
    assert.match(await p.innerText('#storage'),/未保存/);
    assert.equal(downloads.length,count);
    const bigCopy=await reopen(await download('#download'),mixed);
    await bigCopy.close();
    await p.click('#importPlan');await preview(sample);
    assert.ok(await p.isHidden('#importApply')&&await p.isDisabled('#importApply'));
    await p.keyboard.press('Escape');
    await p.click('#undo');assert.equal(await p.locator('.colhead').count(),5);
    await p.click('#redo');assert.deepEqual(record(await download('#download')).plan,mixed);
    await p.click('#undo');

    // 仅视图损坏时可确认改用默认视图。换选文件必须清除上次的确认。
    await p.click('#importPlan');await choose(broken);await p.waitForSelector('#useDefaultView');
    assert.ok(await p.isDisabled('#importApply')&&await p.isVisible('#importPreview'));
    await p.check('#useDefaultView');assert.ok(await p.isEnabled('#importApply'));
    await preview();await choose(broken);await p.waitForSelector('#useDefaultView');
    assert.ok(!await p.isChecked('#useDefaultView')&&await p.isDisabled('#importApply'));
    await p.check('#useDefaultView');await p.click('#importApply');
    const restored=record(await download('#download')).plan;
    assert.equal(restored.view.months,3);
    assert.deepEqual({...restored,view:null},repaired);
    await p.click('#undo');
    await p.click('#importPlan');await preview();
    const source=await p.locator('#importFile').evaluateHandle(el=>el.files[0]);
    await p.click('#importApply');
    assert.equal(await source.evaluate(file=>file.text()),incoming);
    assert.equal(await p.evaluate(()=>!!window.sourceRan),false);
    const copy=await reopen(await download('#download'),plan);

    // 核对同格式导入后普通备份的编辑字段及外部资源隔离。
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
    console.log(channel,'通过空白模板直接导入、205 项完整性、异常拦截、原排期隔离、视图修复、旧格式拒绝及备份重开检查');
  } finally {await browser.close()}
}
(async()=>{
  for(const channel of process.argv.length>2?process.argv.slice(2):['chrome','msedge'])await test(channel);
})().catch(error=>{console.error(error);process.exitCode=1});
