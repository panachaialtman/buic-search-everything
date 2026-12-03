'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const scan=require('../new-letter-scan.js');
const flat=mode=>({...scan.defaults(mode),points:mode===4?
  [{x:0,y:0},{x:1,y:0},{x:1,y:1},{x:0,y:1}]:
  [{x:0,y:0},{x:1,y:0},{x:1,y:1},{x:0,y:1},{x:.5,y:0},{x:.5,y:1}]});
const gradient=(w,h)=>{
  const pixels=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=(y*w+x)*4;
    pixels.set([x,y,40,255],i);
  }
  return pixels;
};
const pixel=(image,x,y)=>[...image.data.slice((y*image.width+x)*4,(y*image.width+x)*4+4)];

test('four points map the output corners to the selected photograph corners',()=>{
  const points=[{x:.1,y:.2},{x:.8,y:.1},{x:.9,y:.8},{x:.2,y:.9}];
  const spec={...flat(4),points};
  const result=scan.warp(gradient(201,201),201,201,spec);
  assert.deepEqual(pixel(result,0,0),[20,40,40,255]);
  assert.deepEqual(pixel(result,result.width-1,0),[160,20,40,255]);
  assert.deepEqual(pixel(result,result.width-1,result.height-1),[180,160,40,255]);
  assert.deepEqual(pixel(result,0,result.height-1),[40,180,40,255]);
  const m=scan.projective(points);
  for(const [u,v,p] of [[0,0,points[0]],[1,0,points[1]],[1,1,points[2]],[0,1,points[3]]]){
    const divisor=m[6]*u+m[7]*v+1;
    assert(Math.abs((m[0]*u+m[1]*v+m[2])/divisor-p.x)<1e-10);
    assert(Math.abs((m[3]*u+m[4]*v+m[5])/divisor-p.y)<1e-10);
  }
});

test('six points keep a tilted fold continuous on both sides',()=>{
  const spec=flat(6);
  spec.points[4]={x:.44,y:.08};spec.points[5]={x:.56,y:.92};
  assert(scan.valid(spec));
  const result=scan.warp(gradient(201,201),201,201,spec);
  const seam=Math.round(result.split*result.width);
  for(let y=0;y<result.height;y+=7){
    const left=pixel(result,seam-1,y),right=pixel(result,seam,y);
    assert(Math.abs(left[0]-right[0])<=3,'the fold must have no horizontal jump');
    assert(Math.abs(left[1]-right[1])<=3,'the fold must have no vertical jump');
  }
  assert.notDeepEqual(pixel(result,seam,0),[100,0,40,255],'the fold controls must change the sampled photograph');
});

test('horizontal folds and rotated scans retain ordered, valid control points',()=>{
  const original=flat(6);
  original.points[4].x=.42;original.points[5].x=.57;
  for(const rotation of [90,180,270,0]){
    const rotated=scan.oriented(original,rotation);
    assert(scan.valid(rotated));
    assert.equal(rotated.axis,rotation%180?'horizontal':'vertical');
    const restored=scan.oriented(rotated,0);
    restored.points.forEach((point,i)=>{
      assert(Math.abs(point.x-original.points[i].x)<1e-12);
      assert(Math.abs(point.y-original.points[i].y)<1e-12);
    });
  }
  const spec=scan.oriented(original,90);
  const result=scan.warp(gradient(201,201),201,201,spec);
  const seam=Math.round(result.split*result.height);
  for(let x=0;x<result.width;x+=9){
    assert(Math.abs(pixel(result,x,seam-1)[0]-pixel(result,x,seam)[0])<=3);
  }
});

test('crossed, collapsed, out-of-range and damaged saved points are rejected',()=>{
  const crossed=flat(4);
  [crossed.points[1],crossed.points[3]]=[crossed.points[3],crossed.points[1]];
  const collapsed=flat(4);collapsed.points[0]=collapsed.points[1];
  const outside=flat(6);outside.points[4].y=-.1;
  for(const spec of [null,{},crossed,collapsed,outside,{...flat(4),rotation:45},
    {...flat(6),points:[...flat(4).points]},{...flat(4),points:[{x:NaN,y:0},...flat(4).points.slice(1)]}]){
    assert.equal(scan.valid(spec),false);
    assert.throws(()=>scan.warp(gradient(20,20),20,20,spec));
  }
});

test('output remains bounded and transparent input is flattened onto white',()=>{
  const spec=flat(4);
  const size=scan.dimensions(10000,10000,spec);
  assert(size.width*size.height<=5e6+5000);
  const result=scan.warp(new Uint8ClampedArray(20*20*4),20,20,spec);
  assert.deepEqual(pixel(result,0,0),[255,255,255,255]);
  assert(scan.valid(JSON.parse(JSON.stringify(spec))));
});
