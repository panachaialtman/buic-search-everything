(function(root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BUICDocumentScan = api;
})(typeof window === 'object' ? window : globalThis, function() {
  'use strict';
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const clamp = value => Math.max(0, Math.min(1, value));
  const corners = ['Top left corner', 'Top right corner', 'Bottom right corner', 'Bottom left corner'];
  const cache = new WeakMap();

  function defaults(mode = 4, rotation = 0, axis = 'vertical') {
    const points = [{x:.06,y:.06}, {x:.94,y:.06}, {x:.94,y:.94}, {x:.06,y:.94}];
    if (mode === 6) points.push(...(axis === 'vertical' ? [{x:.5,y:.06}, {x:.5,y:.94}] : [{x:.06,y:.5}, {x:.94,y:.5}]));
    return {version:1, mode, rotation, axis, points};
  }

  function panels(scan) {
    const [a, b, c, d, e, f] = scan.points;
    if (scan.mode === 4) return [[a,b,c,d]];
    return scan.axis === 'vertical' ? [[a,e,f,d], [e,b,c,f]] : [[a,b,f,e], [e,f,c,d]];
  }

  function valid(scan) {
    if (!scan || scan.version !== 1 || ![4,6].includes(scan.mode) ||
        ![0,90,180,270].includes(scan.rotation) || !['vertical','horizontal'].includes(scan.axis) ||
        !Array.isArray(scan.points) || scan.points.length !== scan.mode) return false;
    if (scan.points.some(p => !p || !Number.isFinite(p.x) || !Number.isFinite(p.y) ||
        p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1)) return false;
    for (const quad of panels(scan)) {
      for (let i = 0; i < 4; i++) {
        const a = quad[i], b = quad[(i+1)%4], c = quad[(i+2)%4];
        if ((b.x-a.x)*(c.y-b.y)-(b.y-a.y)*(c.x-b.x) <= .0001 || distance(a,b) < .008) return false;
      }
    }
    return true;
  }

  function oriented(scan, rotation) {
    const copy = structuredClone(scan);
    const turns = ((rotation - scan.rotation + 360) % 360) / 90;
    for (let i = 0; i < turns; i++) {
      copy.points = copy.points.map(p => ({x:1-p.y, y:p.x}));
      copy.points.unshift(copy.points.splice(3,1)[0]);
      if (copy.mode === 6) {
        copy.axis = copy.axis === 'vertical' ? 'horizontal' : 'vertical';
        const key = copy.axis === 'vertical' ? 'y' : 'x';
        if (copy.points[4][key] > copy.points[5][key]) [copy.points[4],copy.points[5]] = [copy.points[5],copy.points[4]];
      }
    }
    copy.rotation = rotation;
    return copy;
  }

  // Map the output unit square back to the four photographed corners.
  function projective(quad) {
    const [a,b,c,d] = quad;
    const dx1=b.x-c.x, dx2=d.x-c.x, dx3=a.x-b.x+c.x-d.x;
    const dy1=b.y-c.y, dy2=d.y-c.y, dy3=a.y-b.y+c.y-d.y;
    const determinant=dx1*dy2-dx2*dy1;
    const g=(dx3*dy2-dx2*dy3)/determinant, h=(dx1*dy3-dx3*dy1)/determinant;
    return [b.x-a.x+g*b.x, d.x-a.x+h*d.x, a.x,
      b.y-a.y+g*b.y, d.y-a.y+h*d.y, a.y, g, h];
  }

  function dimensions(width, height, scan, maxSide = 2600) {
    const sizes = panels(scan).map(quad => {
      const p = quad.map(v => ({x:v.x*(width-1),y:v.y*(height-1)}));
      return {width:(distance(p[0],p[1])+distance(p[3],p[2]))/2,
        height:(distance(p[0],p[3])+distance(p[1],p[2]))/2};
    });
    const vertical = scan.axis === 'vertical';
    let w = sizes[0].width, h = sizes[0].height, split = .5;
    if (sizes.length === 2) {
      w = vertical ? sizes[0].width+sizes[1].width : (sizes[0].width+sizes[1].width)/2;
      h = vertical ? (sizes[0].height+sizes[1].height)/2 : sizes[0].height+sizes[1].height;
      split = vertical ? sizes[0].width/w : sizes[0].height/h;
    }
    const scale = Math.min(1, maxSide/Math.max(w,h), Math.sqrt(5e6/(w*h)));
    return {width:Math.max(2,Math.round(w*scale)), height:Math.max(2,Math.round(h*scale)), split};
  }

  function warp(data, width, height, scan, maxSide = 2600) {
    if (!valid(scan) || width < 2 || height < 2 || data.length !== width*height*4) throw Error('Choose a separate point for each corner and keep the outline from crossing.');
    const size = dimensions(width,height,scan,maxSide);
    const output = new Uint8ClampedArray(size.width*size.height*4);
    const quads = panels(scan);
    const matrix = scan.mode === 4 ? projective(quads[0]) : null;
    const vertical = scan.axis === 'vertical';
    const splitPixel = Math.max(1, Math.min((vertical ? size.width : size.height)-1,
      Math.round(size.split*(vertical ? size.width : size.height))));
    for (let y=0; y<size.height; y++) {
      for (let x=0; x<size.width; x++) {
        let u = size.width === 1 ? 0 : x/(size.width-1);
        let v = size.height === 1 ? 0 : y/(size.height-1);
        let sx, sy;
        if (matrix) {
          const divisor = matrix[6]*u+matrix[7]*v+1;
          sx = (matrix[0]*u+matrix[1]*v+matrix[2])/divisor;
          sy = (matrix[3]*u+matrix[4]*v+matrix[5])/divisor;
        } else {
          const position=vertical?x:y, total=vertical?size.width:size.height;
          const side=position<splitPixel?0:1;
          const local=side===0?position/splitPixel:(position-splitPixel)/(total-1-splitPixel||1);
          if(vertical)u=local;else v=local;
          const [a,b,c,d]=quads[side];
          // The two bilinear surfaces share the same fold parameter. This
          // keeps every row aligned at the join, including tilted fold lines.
          const top=(1-u)*(1-v), right=u*(1-v), bottom=u*v, left=(1-u)*v;
          sx=top*a.x+right*b.x+bottom*c.x+left*d.x;
          sy=top*a.y+right*b.y+bottom*c.y+left*d.y;
        }
        const px=clamp(sx)*(width-1), py=clamp(sy)*(height-1);
        const x0=Math.floor(px), y0=Math.floor(py), x1=Math.min(x0+1,width-1), y1=Math.min(y0+1,height-1);
        const fx=px-x0, fy=py-y0;
        const indexes=[(y0*width+x0)*4,(y0*width+x1)*4,(y1*width+x0)*4,(y1*width+x1)*4];
        const weights=[(1-fx)*(1-fy),fx*(1-fy),(1-fx)*fy,fx*fy];
        const out=(y*size.width+x)*4;
        for(let channel=0;channel<3;channel++){
          let value=0;
          for(let sample=0;sample<4;sample++){
            const index=indexes[sample],alpha=data[index+3]/255;
            value+=(data[index+channel]*alpha+255*(1-alpha))*weights[sample];
          }
          output[out+channel]=value;
        }
        output[out+3]=255;
      }
    }
    return {data:output,...size};
  }

  function raster(source, scan, maxSide = 2600) {
    if (!valid(scan)) throw Error('This scan crop has invalid points. Undo it or adjust the corners.');
    let entries=cache.get(source);
    if(!entries){entries=new Map();cache.set(source,entries);}
    const key=JSON.stringify(scan)+':'+maxSide;
    if(entries.has(key))return entries.get(key);
    const pixels=source.getContext('2d',{willReadFrequently:true}).getImageData(0,0,source.width,source.height);
    const image=warp(pixels.data,source.width,source.height,scan,maxSide);
    const canvas=document.createElement('canvas');
    canvas.width=image.width;canvas.height=image.height;
    const context=canvas.getContext('2d');
    const result=context.createImageData(image.width,image.height);
    result.data.set(image.data);context.putImageData(result,0,0);
    if(entries.size>=2)entries.delete(entries.keys().next().value);
    entries.set(key,canvas);
    return canvas;
  }

  function mount({apply, remove}) {
    const dialog=document.createElement('dialog');
    dialog.id='nlpdfScanDialog';dialog.className='nlpdf-scan-dialog';
    dialog.setAttribute('aria-labelledby','nlpdfScanTitle');
    dialog.innerHTML = '<header class="nlpdf-scan-head"><h2 id="nlpdfScanTitle">Scan crop</h2><button type="button" data-scan-close aria-label="Close scan crop">×</button></header>'+
      '<div class="nlpdf-scan-tools"><div role="group" aria-label="Scan mode"><button type="button" data-scan-mode="4">4-point scan</button><button type="button" data-scan-mode="6">6-point passport</button></div>'+
      '<label id="nlpdfScanFold">Fold direction <select id="nlpdfScanAxis"><option value="vertical">Left and right pages</option><option value="horizontal">Top and bottom pages</option></select></label>'+
      '<button type="button" id="nlpdfScanReset">Reset points</button></div>'+
      '<p class="nlpdf-scan-instruction" id="nlpdfScanInstruction"></p>'+
      '<div class="nlpdf-scan-tabs" role="group" aria-label="Scan view"><button type="button" data-scan-view="adjust" aria-pressed="true">Adjust points</button><button type="button" data-scan-view="preview" aria-pressed="false">Preview</button></div>'+
      '<div class="nlpdf-scan-body" data-view="adjust"><section class="nlpdf-scan-input" aria-label="Original photo">'+
      '<div class="nlpdf-scan-stage"><div class="nlpdf-scan-photo"><canvas id="nlpdfScanSource"></canvas><svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true"><path class="nlpdf-scan-shade" fill-rule="evenodd"></path><path class="nlpdf-scan-outline"></path><path class="nlpdf-scan-fold-line"></path></svg><div id="nlpdfScanPoints"></div></div>'+
      '<div class="nlpdf-scan-loupe" hidden><canvas width="160" height="160" aria-label="Magnified selected point"></canvas><span></span></div></div>'+
      '</section><section class="nlpdf-scan-output" aria-label="Flattened preview"><h3>Preview</h3><div><canvas id="nlpdfScanPreview"></canvas></div></section></div>'+
      '<footer class="nlpdf-scan-foot"><p id="nlpdfScanStatus" role="status" aria-live="polite"></p><div><button type="button" id="nlpdfScanRemove">Remove scan</button><button type="button" data-scan-close>Cancel</button><button type="button" id="nlpdfScanApply" class="nlpdf-scan-apply">Apply scan</button></div></footer>';
    document.body.append(dialog);
    const $=selector=>dialog.querySelector(selector);
    const photo=$('.nlpdf-scan-photo'),stage=$('.nlpdf-scan-stage'),points=$('#nlpdfScanPoints'),loupe=$('.nlpdf-scan-loupe');
    const sourceCanvas=$('#nlpdfScanSource'),preview=$('#nlpdfScanPreview'),status=$('#nlpdfScanStatus');
    const controls=[...dialog.querySelectorAll('button,select')];
    let original=null,small=null,scan=null,options=null,drag=null,timer=0,revision=0,saving=false;

    function labels() {
      return [...corners,...(scan?.axis==='vertical'?['Top of fold','Bottom of fold']:['Left end of fold','Right end of fold'])];
    }
    function fit() {
      if(!original||!dialog.open)return;
      const width=Math.max(60,stage.clientWidth-52),height=Math.max(60,stage.clientHeight-52);
      const factor=Math.min(width/original.width,height/original.height);
      photo.style.width=original.width*factor+'px';photo.style.height=original.height*factor+'px';
    }
    function close() {
      if(saving)return;
      dialog.close();
    }
    function reset(axis=scan.axis) {
      const next=defaults(scan.mode,scan.rotation,axis);
      next.points.splice(0,4,...scan.points.slice(0,4).map(p=>({...p})));
      if(scan.mode===6){
        const [a,b,c,d]=next.points;
        const mid=(p,q)=>({x:(p.x+q.x)/2,y:(p.y+q.y)/2});
        next.points[4]=axis==='vertical'?mid(a,b):mid(a,d);
        next.points[5]=axis==='vertical'?mid(d,c):mid(b,c);
      }
      scan=next;
    }
    function drawLoupe(index) {
      const canvas=loupe.querySelector('canvas'),context=canvas.getContext('2d');
      const p=scan.points[index],cx=p.x*(original.width-1),cy=p.y*(original.height-1),size=Math.min(original.width,original.height)/9;
      context.fillStyle='#fff';context.fillRect(0,0,160,160);
      context.drawImage(original,cx-size/2,cy-size/2,size,size,0,0,160,160);
      context.strokeStyle='#1959d1';context.lineWidth=1;
      context.beginPath();context.moveTo(80,0);context.lineTo(80,160);context.moveTo(0,80);context.lineTo(160,80);context.stroke();
      loupe.querySelector('span').textContent=labels()[index];
      loupe.hidden=false;
      loupe.style.top=p.y>.5?'10px':'auto';loupe.style.bottom=p.y>.5?'auto':'10px';
    }
    function draw() {
      const order=scan.mode===4?[0,1,2,3]:scan.axis==='vertical'?[0,4,1,2,5,3]:[0,1,5,2,3,4];
      const outline=order.map((index,i)=>(i?'L':'M')+(scan.points[index].x*1000)+','+(scan.points[index].y*1000)).join(' ')+' Z';
      $('.nlpdf-scan-shade').setAttribute('d','M0 0 H1000 V1000 H0 Z '+outline);
      $('.nlpdf-scan-outline').setAttribute('d',outline);
      $('.nlpdf-scan-fold-line').setAttribute('d',scan.mode===6?'M'+scan.points[4].x*1000+','+scan.points[4].y*1000+' L'+scan.points[5].x*1000+','+scan.points[5].y*1000:'');
      for(const control of points.children){
        const p=scan.points[Number(control.dataset.scanPoint)];
        control.style.left=p.x*100+'%';control.style.top=p.y*100+'%';
      }
      dialog.classList.toggle('nlpdf-scan-invalid',!valid(scan));
    }
    function changed() {
      draw();revision++;
      clearTimeout(timer);
      $('#nlpdfScanApply').disabled=true;
      if(!valid(scan)){
        status.textContent='Keep the corners in order and each side of the fold inside the outline.';
        preview.hidden=true;
        return;
      }
      status.textContent='Updating preview…';
      const token=revision;
      timer=setTimeout(()=>{
        if(!dialog.open||token!==revision)return;
        try {
          const result=raster(small,scan,800);
          preview.width=result.width;preview.height=result.height;
          preview.getContext('2d').drawImage(result,0,0);
          preview.hidden=false;
          status.textContent='Check the preview, then apply.';
          $('#nlpdfScanApply').disabled=saving;
        } catch(error) {
          status.textContent=error.message;preview.hidden=true;
        }
      },100);
    }
    function renderControls() {
      points.replaceChildren();
      scan.points.forEach((p,index)=>{
        const control=document.createElement('button');
        control.type='button';control.dataset.scanPoint=index;
        control.className='nlpdf-scan-point'+(index>3?' fold':'');
        control.setAttribute('aria-label',labels()[index]);
        control.title=labels()[index]+'. Drag or use arrow keys.';
        control.onfocus=()=>drawLoupe(index);
        control.onblur=()=>{if(!drag)loupe.hidden=true;};
        control.onkeydown=event=>{
          if(saving||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))return;
          event.preventDefault();event.stopPropagation();
          const step=event.shiftKey?10:1;
          const p=scan.points[index];
          p.x=clamp(p.x+(event.key==='ArrowLeft'?-step:event.key==='ArrowRight'?step:0)/original.width);
          p.y=clamp(p.y+(event.key==='ArrowUp'?-step:event.key==='ArrowDown'?step:0)/original.height);
          changed();drawLoupe(index);
        };
        points.append(control);
      });
      for(const button of dialog.querySelectorAll('[data-scan-mode]'))button.setAttribute('aria-pressed',String(Number(button.dataset.scanMode)===scan.mode));
      $('#nlpdfScanFold').hidden=scan.mode!==6;
      $('#nlpdfScanAxis').value=scan.axis;
      $('#nlpdfScanInstruction').textContent=scan.mode===4?'Drag the four points to the document corners. Use arrow keys for fine adjustments.':'Place four points on the outer corners and two on the centre fold. Choose the fold direction to match your photo.';
      changed();
    }
    points.addEventListener('pointerdown',event=>{
      const button=event.target.closest('[data-scan-point]');
      if(!button||saving||event.button!==0)return;
      const index=Number(button.dataset.scanPoint),bounds=photo.getBoundingClientRect();
      drag={index,id:event.pointerId,bounds};
      button.setPointerCapture(event.pointerId);button.focus();
      drawLoupe(index);event.preventDefault();
    });
    points.addEventListener('pointermove',event=>{
      if(!drag||drag.id!==event.pointerId||saving)return;
      const {index,bounds}=drag;
      scan.points[index]={x:clamp((event.clientX-bounds.left)/bounds.width),y:clamp((event.clientY-bounds.top)/bounds.height)};
      changed();drawLoupe(index);
    });
    const stop=()=>{drag=null;loupe.hidden=true;};
    points.addEventListener('pointerup',stop);points.addEventListener('pointercancel',stop);
    for(const button of dialog.querySelectorAll('[data-scan-mode]'))button.onclick=()=>{
      if(saving||Number(button.dataset.scanMode)===scan.mode)return;
      scan.mode=Number(button.dataset.scanMode);
      reset();renderControls();
    };
    $('#nlpdfScanAxis').onchange=()=>{if(!saving){reset($('#nlpdfScanAxis').value);renderControls();}};
    $('#nlpdfScanReset').onclick=()=>{if(!saving){scan=defaults(scan.mode,scan.rotation,scan.axis);renderControls();loupe.hidden=true;}};
    for(const button of dialog.querySelectorAll('[data-scan-view]'))button.onclick=()=>{
      $('.nlpdf-scan-body').dataset.view=button.dataset.scanView;
      for(const item of dialog.querySelectorAll('[data-scan-view]'))item.setAttribute('aria-pressed',String(item===button));
      fit();
    };
    for(const button of dialog.querySelectorAll('[data-scan-close]'))button.onclick=close;
    async function commit(isRemoval) {
      if(saving||(!isRemoval&&!valid(scan)))return;
      saving=true;controls.forEach(control=>control.disabled=true);
      points.querySelectorAll('button').forEach(control=>control.disabled=true);
      status.textContent=isRemoval?'Restoring photo…':'Applying scan…';
      try {
        const applied=await(isRemoval?remove(options):apply(structuredClone(scan),options));
        if(applied===false)throw Error('The selected page changed. Close this window and reopen Scan crop.');
        saving=false;dialog.close();
      } catch(error) {
        status.textContent=error.message||'Could not apply this scan. Adjust the points and try again.';
      } finally {
        saving=false;
        controls.forEach(control=>control.disabled=false);
        points.querySelectorAll('button').forEach(control=>control.disabled=false);
        $('#nlpdfScanApply').disabled=!scan||!valid(scan);
      }
    }
    $('#nlpdfScanApply').onclick=()=>commit(false);
    $('#nlpdfScanRemove').onclick=()=>commit(true);
    dialog.addEventListener('cancel',event=>{if(saving)event.preventDefault();});
    dialog.addEventListener('close',()=>{
      clearTimeout(timer);revision++;drag=null;original=small=null;
      loupe.hidden=true;
    });
    new ResizeObserver(fit).observe(stage);
    return {
      dialog,
      open(source,settings) {
        options=settings;original=source;
        scan=settings.scan?oriented(settings.scan,settings.rotation):defaults(4,settings.rotation);
        sourceCanvas.width=source.width;sourceCanvas.height=source.height;
        sourceCanvas.getContext('2d').drawImage(source,0,0);
        small=document.createElement('canvas');
        const scale=Math.min(1,800/Math.max(source.width,source.height));
        small.width=Math.max(2,Math.round(source.width*scale));small.height=Math.max(2,Math.round(source.height*scale));
        small.getContext('2d').drawImage(source,0,0,small.width,small.height);
        $('#nlpdfScanRemove').hidden=!settings.scan;
        $('.nlpdf-scan-body').dataset.view='adjust';
        for(const button of dialog.querySelectorAll('[data-scan-view]'))button.setAttribute('aria-pressed',String(button.dataset.scanView==='adjust'));
        dialog.showModal();fit();renderControls();
      }
    };
  }
  return {defaults,panels,valid,oriented,dimensions,projective,warp,raster,mount};
});
