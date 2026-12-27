// node tests/v1.4-import.cjs [chrome|msedge]。只使用内存中的虚构排期和浏览器临时下载。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium} = require('playwright');
const html = fs.readFileSync(require.resolve('../index.html'),'utf8');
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
const legacy = '<!doctype html><title>旧程序</title><script>window.legacyRan=true</script>'+
  '<img src="https://legacy.test/old.png"><link rel="stylesheet" href="https://legacy.test/old.css">'+block(file);

async function test(channel) {
  const browser = await chromium.launch({channel,headless:true});
  try {
    const ctx = await browser.newContext({offline:true});
    ctx.setDefaultTimeout(6000);
    const errors = [], requests = [], downloads = [];
    ctx.on('page',page=>page.on('pageerror',e=>errors.push(e.message)));
    ctx.on('request',r=>{if(r.url().startsWith('https://legacy.test/'))requests.push(r.url())});
    const p = await ctx.newPage();
    p.on('download',d=>downloads.push(d.suggestedFilename()));
    const url = 'https://dayrill.test/';
    await p.route(url,r=>r.fulfill({contentType:'text/html;charset=utf-8',body:html}));
    await p.goto(url);
    async function download(button) {
      const [d] = await Promise.all([p.waitForEvent('download'),p.click(button)]);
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
    const invalid = [
      '<html>没有排期</html>',block(file).slice(0,-9),block(file)+block(file),block(file).replace('application/json','text/plain'),
      block(file).replace('{',''),block({...file,format:'VerticalGantt/2'}),
      ...[
        q=>q.projects=[], q=>q.items=null, q=>q.projects[1].id='p1', q=>q.items[2].id='fixed', q=>q.items[2].id='bad,id',
        q=>q.items[0].p='unknown', q=>q.items[0].b=start, q=>q.items[0].a+=.5, q=>q.items[0].status='未知',
        q=>q.items[1].parent='missing', q=>q.items[1].p='p2', q=>q.items[1].parent='n', q=>q.items[0].parent='n',
        q=>q.items[1].follow='false', q=>q.items[1].critical=1, q=>q.view.span=0
      ].map(change=>{const copy=structuredClone(file);change(copy.plan);return block(copy)})
    ];
    await p.click('#importPlan');
    for(const body of invalid){
      await preview();await choose(body);
      await p.waitForSelector('#importError:visible');
      assert.ok((await p.innerText('#importError')).trim());
      assert.ok(await p.isDisabled('#importConfirm'));
      assert.equal(await p.isVisible('#importPreview'),false);
    }
    await p.click('#pop .formfoot [data-act=cancel]');
    assert.equal(downloads.length,2);
    await unchanged();

    await p.click('#importPlan');
    await preview();
    const source = await p.locator('#importFile').evaluateHandle(el=>el.files[0]);
    const upgraded = await download('#importConfirm'), data = record(upgraded);
    assert.equal(await source.evaluate(file=>file.text()),legacy);
    assert.equal(await p.evaluate(()=>Boolean(window.legacyRan)),false);
    assert.doesNotMatch(upgraded,/legacyRan|legacy\.test\/old\./);
    assert.equal(downloads.length,4);
    assert.equal(downloads.at(-1),'Dayrill-升级副本.html');
    assert.equal(data.format,file.format);
    assert.ok(data.id&&data.id!==file.id&&data.id!==record(html).id);
    assert.equal(data.version,0);
    assert.deepEqual(data.plan,plan);
    await unchanged();
    await p.keyboard.press('Control+Shift+z');
    assert.equal(await p.locator('.name').last().innerText(),'准备重做的项目');
    await p.keyboard.press('Control+z');await p.keyboard.press('Control+z');
    assert.ok(await p.isDisabled('#undo'));
    assert.doesNotMatch(await p.innerText('#storage'),/未保存/);

    // 重新加载实际下载的 HTML，检查程序来源、编辑字段及外部资源隔离。
    const copy = await ctx.newPage();
    await copy.route(url,r=>r.fulfill({contentType:'text/html;charset=utf-8',body:upgraded}));
    await copy.goto(url);
    assert.ok((await copy.textContent('#gantt-js'))===(await p.textContent('#gantt-js')),'副本应使用当前版程序');
    assert.equal(await copy.evaluate(()=>Boolean(window.legacyRan)),false);
    await copy.click('.point[data-key="fixed"]');
    assert.equal(await copy.isChecked('#follow'),false);
    assert.equal(await copy.isChecked('#critical'),true);
    await copy.keyboard.press('Escape');await copy.click('.point[data-key="n"]');
    assert.equal(await copy.isChecked('#follow'),true);
    await copy.keyboard.press('Escape');await copy.click('.tag[data-key="stage"]');
    assert.equal(await copy.inputValue('#note'),task.note);
    assert.deepEqual(requests,[]);
    assert.deepEqual(errors,[]);
    console.log(channel,'通过旧排期预览、数据校验、安全隔离、原排期保护和升级副本重开检查');
  } finally {await browser.close()}
}
(async()=>{
  for(const channel of process.argv.length>2?process.argv.slice(2):['chrome','msedge'])await test(channel);
})().catch(error=>{console.error(error);process.exitCode=1});
