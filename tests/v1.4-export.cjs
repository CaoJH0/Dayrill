// node tests/v1.4-export.cjs [chrome|msedge]。在离线浏览器中核对画布绘制内容和真实下载。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium} = require('playwright');
const html = fs.readFileSync(require.resolve('../index.html'),'utf8');
const raw = html.match(/<script id="plan-data" type="application\/json">(.*?)<\/script>/)[1];
const start = Date.UTC(2026,11,28)/86400000;
const projects = ['场地','节目','物料','摊位','设计','结算'].map((name,i)=>({name,id:'p'+i}));
const node = (id,p,a,more={})=>({id,title:id,p,a:start+a,status:'未开始',note:'私密备注',...more});
const items = [
  node('搭建','p0',-2,{b:start+4000,status:'进行中'}),
  node('灯光','p0',4,{parent:'搭建',follow:false,critical:true}),
  node('排练','p1',0),node('路牌','p2',6),node('招募','p3',1,{status:'已完成'}),
  node('付尾款','p5',3),node('回访','p0',29),node('范围外','p1',30)
];
async function test(channel) {
  const browser = await chromium.launch({channel,headless:true});
  try {
    const p = await browser.newPage({offline:true,viewport:{width:1280,height:810}});
    p.setDefaultTimeout(7000);
    const errors = [], downloads = [], url = 'https://dayrill.test/';
    p.on('pageerror',e=>errors.push(e.message));
    p.on('download',d=>downloads.push(d.suggestedFilename()));
    // 记录实际写入每页的文字，避免依赖 OCR 或特定系统的字体像素。
    await p.addInitScript(()=>{
      const proto = CanvasRenderingContext2D.prototype;
      const fillText = proto.fillText, fillRect = proto.fillRect;
      proto.fillRect = function(...args){
        if(this.canvas.id==='shareCanvas'&&args[0]===0&&args[1]===0)window.labels=[];
        return fillRect.apply(this,args);
      };
      proto.fillText = function(...args){
        if(this.canvas.id==='shareCanvas')window.labels.push(args[0]);
        return fillText.apply(this,args);
      };
    });
    let source;
    await p.route(url,r=>r.fulfill({contentType:'text/html;charset=utf-8',body:source}));
    async function load(values,columns=projects,view={start,span:7,months:0}) {
      const data = JSON.parse(raw);
      data.plan = {projects:columns,items:values,view};
      source = html.replace(raw,()=>JSON.stringify(data));
      await p.goto(url);
      await p.waitForSelector('.lane');
    }
    const act = k=>p.click('[data-act="'+k+'"]:visible');
    const labels = ()=>p.evaluate(()=>window.labels.join('|'));
    const esc = ()=>p.keyboard.press('Escape');
    const open = ()=>p.click('#exportPlan');
    const image = async type=>Buffer.from(await p.locator('#shareCanvas').evaluate((c,t)=>
      c.toDataURL('image/'+t,.95).split(',')[1],type),'base64');
    async function download(button){
      const [d] = await Promise.all([p.waitForEvent('download'),p.click(button)]);
      const bytes = fs.readFileSync(await d.path());
      await d.delete();
      return bytes;
    }
    async function invalid(reason){
      assert.match(await p.innerText('#shareError'),reason);
      assert.ok(await p.isHidden('#shareCanvas'));
      assert.ok(await p.isDisabled('#sharePng')&&await p.isDisabled('#sharePdf'));
    }

    await load(items);
    const range = await p.getAttribute('#range','title');
    await open();
    assert.equal(await p.inputValue('#shareStart'),'2026-12-28');
    assert.equal(await p.inputValue('#shareEnd'),'2027-01-03');
    assert.ok(await p.isDisabled('#shareStart'));
    assert.match(await p.innerText('#shareScope'),/6 个项目.*6 项安排/);
    assert.match(await labels(),/场地.*续 · 搭建.*灯光.*节目.*排练.*物料.*路牌/);
    assert.doesNotMatch(await labels(),/私密备注|回访|付尾款|范围外|另存副本|导出/);
    await p.click('#shareCanvas');
    assert.equal(await p.getAttribute('#shareCanvas','aria-pressed'),'true');
    await p.click('#shareCanvas');
    const first = await image('jpeg');
    await act('forward');
    assert.match(await labels(),/2026-12-28.*2027-01-03.*摊位.*招募.*结算.*付尾款/);
    const second = await image('jpeg');
    const png = await download('#sharePng');
    assert.match(downloads.at(-1),/-p2\.png$/);
    assert.equal(png.toString('hex',0,8),'89504e470d0a1a0a');
    assert.ok(png.equals(await image('png')),'PNG 应和正在预览的第 2 页一致');
    const pdf = await download('#sharePdf'), text = pdf.toString('latin1');
    assert.match(downloads.at(-1),/\.pdf$/);
    assert.match(text,/^%PDF-1\.4/);
    assert.match(text,/\/Count 2 .*\/MediaBox \[0 0 841\.89 595\.28\]/);
    assert.equal((text.match(/\/Type \/Page /g)||[]).length,2);
    assert.ok(pdf.indexOf(first)>0&&pdf.indexOf(second)>pdf.indexOf(first),'PDF 两页应与预览一致，顺序不受当前页影响');
    const xref = Number(text.match(/startxref\n(\d+)\n%%EOF/)[1]);
    assert.equal(text.slice(xref,xref+4),'xref');
    const rows = [...text.slice(xref).matchAll(/(\d{10}) 00000 n\r\n/g)];
    assert.equal(rows.length,7);
    rows.forEach((row,i)=>assert.ok(text.startsWith((i+1)+' 0 obj',Number(row[1]))));

    await act('custom');
    const top = (await p.locator('#shareStart').boundingBox()).y;
    await p.fill('#shareEnd','2026-12-27');await invalid(/早于/);
    assert.ok(Math.abs((await p.locator('#shareStart').boundingBox()).y-top)<2,'日期有误时不要移动输入框');
    await p.fill('#shareEnd','');await invalid(/有效/);
    await p.fill('#shareEnd','9999-12-31');await invalid(/缩短/);
    await p.fill('#shareStart','2050-01-01');await invalid(/没有/);
    await p.fill('#shareStart','2026-12-28');await p.fill('#shareEnd','2027-01-26');
    const all = [];
    while(true){
      all.push(await labels());
      if(await p.isDisabled('[data-act=forward]'))break;
      await act('forward');
    }
    assert.equal(all.length,3,'省略最后一组完全空白的页面');
    assert.match(all[2],/2027-01-12.*2027-01-26.*场地.*续 · 搭建.*回访/);
    assert.doesNotMatch(all.join('|'),/范围外|私密备注/);
    await act('current');assert.equal(await p.inputValue('#shareEnd'),'2027-01-03');
    await esc();
    assert.equal(await p.getAttribute('#range','title'),range);
    assert.ok(await p.isDisabled('#undo'));
    assert.equal(downloads.length,2);

    await p.click('#projectView');
    await p.locator('.projectRow[data-p=p1] input').uncheck();
    await p.click('.projectRow[data-p=p2] .fold-toggle');await act('done');
    await p.click('#filter');await act('unfinished');
    await p.setViewportSize({width:320,height:660});
    await open();
    assert.match(await labels(),/灯光.*付尾款/);
    assert.doesNotMatch(await labels(),/节目|排练|物料|路牌|招募|私密备注/);
    assert.ok(await p.evaluate(()=>document.body.scrollWidth<=innerWidth&&document.querySelector('#pop').scrollWidth<=document.querySelector('#pop').clientWidth));
    await act('custom');
    await p.fill('#shareEnd','2027-01-01');await p.fill('#shareStart','2027-01-01');
    assert.match(await labels(),/灯光/);assert.doesNotMatch(await labels(),/付尾款/);
    await esc();
    assert.equal(await p.locator('.lane').count(),5);
    assert.equal(await p.locator('.lane.folded').count(),1);
    assert.ok(await p.isVisible('#clearFilter'));
    assert.ok(await p.isDisabled('#undo'));

    // 滚动暂停在一天中间时，屏外节点仅在指定整日范围时导出。
    await load([node('屏外','p0',0),node('可见','p0',1)],projects.slice(0,1),{start:start+.8,span:5,months:0});
    assert.equal(await p.locator('.point[data-key="屏外"]').count(),0);
    await open();
    assert.match(await labels(),/可见/);assert.doesNotMatch(await labels(),/屏外/);
    await act('custom');assert.match(await labels(),/屏外/);
    await esc();

    // 单日超过一页、并行任务需要拆列时，续页仍应能找到每一个名称。
    await load(Array.from({length:52},(_,i)=>node('条目'+i,'p0',0,i<7?{b:start}:{})),projects.slice(0,1));
    await open();
    const names = [];
    do {
      assert.match(await labels(),/2026-12-28.*场地/);
      names.push(...(await labels()).match(/条目\d+/g)||[]);
      if(await p.isDisabled('[data-act=forward]'))break;
      await act('forward');
    }while(names.length<=52);
    assert.equal(names.length,52);
    assert.equal(new Set(names).size,52);
    await esc();
    await p.evaluate(()=>{
      const get = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function(...args){
        return this.id==='shareCanvas'?null:get.apply(this,args);
      };
    });
    await open();await invalid(/绘制预览失败/);
    assert.deepEqual(errors,[]);
    console.log(channel,'通过分享范围、跨年分页、密集安排、PNG 与 PDF 下载和预览一致性检查');
  } finally {await browser.close()}
}
(async()=>{
  for(const channel of process.argv.length>2?process.argv.slice(2):['chrome','msedge'])await test(channel);
})().catch(e=>{console.error(e);process.exitCode=1});
