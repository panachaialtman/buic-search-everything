import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
import {chromium} from 'playwright';

await mkdir('test-results',{recursive:true});
const source=await readFile(new URL('../new-letter-pdf-v1.js',import.meta.url),'utf8');
const boot="if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>build().catch(console.error),{once:true});else build().catch(console.error);";
assert.equal(source.split(boot).length,2);
const hooks='window.__scanTest={state,sourceRaster,cropRotateRaster,addDocPage,reviewSaveDraft,reviewSavedDrafts,reviewDraftRecord,reviewValidateDraft};';
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
const page=await browser.newPage({viewport:{width:1440,height:950},acceptDownloads:true});
page.setDefaultTimeout(15000);
const errors=[];
page.on('pageerror',error=>errors.push(error.message));
page.on('dialog',dialog=>dialog.accept());
await page.addInitScript(()=>sessionStorage.setItem('buic-student-memory-staff-token-v1','scan-test-only'));
await page.route('https://buic-central-hub.vercel.app/**',route=>{
  const path=new URL(route.request().url()).pathname;
  return route.fulfill({contentType:'application/json',headers:{'access-control-allow-origin':'*'},
    body:JSON.stringify(path==='/api/staff/session'?{ok:true,staff:{id:'scan-test',username:'scan-test'}}:{available:false})});
});
await page.route('**/new-letter-pdf-v1.js*',route=>route.fulfill({contentType:'application/javascript',body:source.replace(boot,hooks+boot)}));
const url=process.env.BUIC_TEST_URL||'http://127.0.0.1:8123/';
const tool=()=>page.locator('#nlpdfToolRail [data-tool="scan"]');
const dialog=()=>page.locator('#nlpdfScanDialog');
const ready=async()=>{await page.locator('#nlpdfScanApply').waitFor();await page.waitForFunction(()=>!document.querySelector('#nlpdfScanApply').disabled);};
const drag=async(index,x,y)=>{
  const button=page.locator('[data-scan-point="'+index+'"]');
  const box=await button.boundingBox(),photo=await page.locator('.nlpdf-scan-photo').boundingBox();
  assert(box&&photo);
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
  await page.mouse.down();
  await page.mouse.move(photo.x+x*photo.width,photo.y+y*photo.height,{steps:5});
  await page.mouse.up();
};
try {
  await page.goto(url);
  await page.locator('#buicWorkspaceAuth').waitFor({state:'hidden'});
  await page.locator('[data-workspace="documents"]').click();
  await page.locator('#nlpdfAddFiles').waitFor();
  assert(await tool().isDisabled());
  const png=await page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=1000;c.height=800;
    const ctx=c.getContext('2d');
    ctx.fillStyle='#66492f';ctx.fillRect(0,0,1000,800);
    ctx.fillStyle='#fffdf7';ctx.beginPath();ctx.moveTo(120,144);ctx.lineTo(850,64);ctx.lineTo(900,672);ctx.lineTo(80,720);ctx.closePath();ctx.fill();
    ctx.fillStyle='#184784';ctx.font='bold 28px sans-serif';ctx.fillText('PASSPORT SAMPLE',210,240);
    ctx.fillStyle='#386199';
    for(let y=300;y<610;y+=45)ctx.fillRect(190,y,550,5);
    return c.toDataURL().split(',')[1];
  });
  await page.locator('#nlpdfFileInput').setInputFiles({name:'sample-photo.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await page.waitForFunction(()=>window.__scanTest.state.pages.length===1);
  const originalBytes=await page.evaluate(()=>[...window.__scanTest.state.sources.values()][0].bytes.length);
  await tool().click();await ready();
  assert.equal(await page.locator('[data-scan-point]').count(),4);
  assert.equal(await page.evaluate(()=>Boolean(window.__scanTest.state.pages[0].scan)),false);
  await drag(0,.12,.18);await drag(1,.85,.08);await drag(2,.9,.84);await drag(3,.08,.9);await ready();
  const photoBefore=await page.locator('#nlpdfScanSource').evaluate(c=>c.toDataURL());
  await page.getByRole('button',{name:'Top left corner',exact:true}).focus();
  await page.getByRole('button',{name:'Top left corner',exact:true}).press('ArrowRight');
  await ready();
  assert.equal(await page.locator('.nlpdf-scan-loupe').isVisible(),true);
  assert.equal(await page.locator('#nlpdfScanSource').evaluate(c=>c.toDataURL()),photoBefore,'magnifier must leave the source canvas intact');
  await page.getByRole('button',{name:'Top left corner',exact:true}).press('ArrowLeft');
  await ready();
  await page.screenshot({path:'test-results/new-letter-scan-four-points.png'});
  await page.locator('#nlpdfScanApply').click();
  await dialog().waitFor({state:'hidden'});
  const four=await page.evaluate(()=>structuredClone(window.__scanTest.state.pages[0].scan));
  assert.equal(four.mode,4);
  assert.equal(four.points.length,4);
  assert(Math.abs(four.points[0].x-.12)<.01);
  await page.locator('#nlpdfUndo').click();
  await page.waitForFunction(()=>!window.__scanTest.state.pages[0].scan);
  await page.locator('#nlpdfRedo').click();
  await page.waitForFunction(()=>Boolean(window.__scanTest.state.pages[0].scan));
  assert.deepEqual(await page.evaluate(()=>window.__scanTest.state.pages[0].scan),four);
  const beforeRotation=await page.evaluate(async()=>{
    const api=window.__scanTest,p=api.state.pages[0],c=api.cropRotateRaster(await api.sourceRaster(p),p);
    return [c.width,c.height];
  });
  await page.locator('#nlpdfRotateRight').click();
  const afterRotation=await page.evaluate(async()=>{
    const api=window.__scanTest,p=api.state.pages[0],c=api.cropRotateRaster(await api.sourceRaster(p),p);
    return [c.width,c.height];
  });
  assert.deepEqual(afterRotation,[beforeRotation[1],beforeRotation[0]]);
  await tool().click();await ready();
  await page.getByRole('button',{name:'6-point passport',exact:true}).click();
  await page.locator('#nlpdfScanAxis').selectOption('horizontal');await ready();
  assert.equal(await page.locator('[data-scan-point]').count(),6);
  await drag(4,.11,.46);await drag(5,.88,.56);await ready();
  await page.screenshot({path:'test-results/new-letter-scan-six-points.png'});
  await page.locator('#nlpdfScanApply').click();await dialog().waitFor({state:'hidden'});
  const six=await page.evaluate(()=>structuredClone(window.__scanTest.state.pages[0].scan));
  assert.equal(six.mode,6);assert.equal(six.axis,'horizontal');assert.equal(six.rotation,90);
  assert.equal(await page.evaluate(()=>[...window.__scanTest.state.sources.values()][0].bytes.length),originalBytes);
  await tool().click();await ready();
  await drag(0,.97,.97);
  assert(await page.locator('#nlpdfScanApply').isDisabled());
  assert.match(await page.locator('#nlpdfScanStatus').textContent(),/corners/);
  await page.getByRole('button',{name:'Cancel',exact:true}).click();await dialog().waitFor({state:'hidden'});
  assert.deepEqual(await page.evaluate(()=>window.__scanTest.state.pages[0].scan),six);

  const exported=await page.evaluate(async()=>{
    const api=window.__scanTest,output=await window.PDFLib.PDFDocument.create();
    await api.addDocPage(output,api.state.pages[0]);
    const bytes=await output.save();
    const pdf=await window.pdfjsLib.getDocument({data:bytes.slice()}).promise;
    const p=await pdf.getPage(1),viewport=p.getViewport({scale:1});
    const c=document.createElement('canvas');c.width=viewport.width;c.height=viewport.height;
    await p.render({canvasContext:c.getContext('2d'),viewport}).promise;
    const png=c.toDataURL().split(',')[1];pdf.destroy();
    return {pageCount:output.getPageCount(),size:bytes.length,png};
  });
  assert.equal(exported.pageCount,1);assert(exported.size>3000);
  const fs=await import('node:fs/promises');
  await fs.writeFile('test-results/new-letter-scan-export.png',Buffer.from(exported.png,'base64'));

  await page.evaluate(()=>window.__scanTest.reviewSaveDraft());
  await page.reload();
  await page.locator('[data-workspace="documents"]').click();
  await page.waitForFunction(()=>window.__scanTest?.state.pages[0]?.scan?.mode===6);
  assert.deepEqual(await page.evaluate(()=>window.__scanTest.state.pages[0].scan),six);
  await page.locator('#nlpdfGridView').click();
  await page.locator('#nlpdfGrid [data-page-id]').waitFor();
  await page.locator('#nlpdfSingleView').click();
  await tool().click();await ready();
  await page.locator('#nlpdfScanRemove').click();await dialog().waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>Boolean(window.__scanTest.state.pages[0].scan)),false);
  await page.locator('#nlpdfUndo').click();
  await page.waitForFunction(()=>window.__scanTest.state.pages[0]?.scan?.mode===6);
  await page.setViewportSize({width:390,height:844});
  await tool().click();await ready();
  assert.equal(await page.locator('[data-scan-point]').count(),6);
  await page.locator('[data-scan-view="preview"]').click();
  assert(await page.locator('#nlpdfScanPreview').isVisible());
  assert(await dialog().evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await page.screenshot({path:'test-results/new-letter-scan-mobile.png'});
  await page.keyboard.press('Escape');await dialog().waitFor({state:'hidden'});

  // The scan also reaches PDF-source export, which ordinarily uses vector embedding.
  const pdfBuffer=await page.evaluate(async()=>{
    const doc=await window.PDFLib.PDFDocument.create(),p=doc.addPage([600,400]);
    p.drawRectangle({x:0,y:0,width:600,height:400,color:window.PDFLib.rgb(.8,.2,.1)});
    return [...await doc.save()];
  });
  await page.setViewportSize({width:1440,height:950});
  await page.locator('#nlpdfFileInput').setInputFiles({name:'source.pdf',mimeType:'application/pdf',buffer:Buffer.from(pdfBuffer)});
  await page.waitForFunction(()=>window.__scanTest.state.pages.length===2);
  await page.waitForFunction(()=>document.querySelectorAll('#nlpdfFilmstrip [data-page-id]').length===2);
  await page.locator('#nlpdfFilmstrip [data-page-id]').last().click();
  await tool().click();await ready();await page.locator('#nlpdfScanApply').click();await dialog().waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>window.__scanTest.state.pages[1].scan.mode),4);
  assert.equal(await page.evaluate(async()=>{
    const api=window.__scanTest,doc=await window.PDFLib.PDFDocument.create();
    await api.addDocPage(doc,api.state.pages[1]);return doc.getPageCount();
  }),1);
  assert.deepEqual(errors,[]);
  console.log('PASS draggable and keyboard points, magnifier, 4/6-point previews, both fold directions, rotation, undo/redo, cancel, original preservation, saved draft reload, mobile and image/PDF export');
} finally {await browser.close();}
