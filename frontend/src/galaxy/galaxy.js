import { compressImageToJpegDataUrl, ImageError } from '../admin/images.js';
(function () {
'use strict';
/* ===== Thiên hà tình yêu — nguyên bản không gian từ "Thiên hà tình yêu.html", tích hợp làm điểm đến sau hầm băng ===== */
window.__GALAXY_BOOT__ = function () {
  if (window.__GALAXY_BUILT__) return true;
  window.__GALAXY_BUILT__ = true;
  try {
const R=Math.random, scene=new THREE.Scene(), cam=new THREE.PerspectiveCamera(55,1,.1,900);
// Round 11 (mobile): nhận diện máy yếu/điện thoại — cùng tiêu chí với game.js (pointer coarse / UA mobile / CPU ≤4 / RAM ≤4GB)
const GX_WEAK=(window.matchMedia&&window.matchMedia('(pointer: coarse)').matches)||/Android|iPhone|iPad|iPod|Mobile|Tablet/i.test(navigator.userAgent)||(navigator.hardwareConcurrency&&navigator.hardwareConcurrency<=4)||(navigator.deviceMemory&&navigator.deviceMemory<=4);
// Round 11 (mobile): máy yếu/điện thoại — tắt MSAA, cap DPR 1.25 (trước đây luôn min(dpr,2) → 780×1688 trên
// màn 390×844 DPR3, galaxy FPS tụt ~27-38); composer/bloom chạy ở 1.0× CSS px (xem dưới) thay vì 2×.
const ren=new THREE.WebGLRenderer({antialias:!GX_WEAK});
const DPR=Math.min(devicePixelRatio||1,GX_WEAK?1.5:2);
ren.setPixelRatio(DPR);ren.setClearColor(0x07040b);document.getElementById('galaxy-root').appendChild(ren.domElement);
function tex(s,draw){const c=document.createElement('canvas');c.width=c.height=s;draw(c.getContext('2d'),s);const T=new THREE.CanvasTexture(c);T.anisotropy=ren.capabilities.getMaxAnisotropy();return T}
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x)),lerp=(a,b,t)=>a+(b-a)*t;
const smooth=x=>{x=clamp(x,0,1);return x*x*x*(x*(x*6-15)+10)};
function rgba(col,a){const c=new THREE.Color(col);return `rgba(${Math.round(c.r*255)},${Math.round(c.g*255)},${Math.round(c.b*255)},${a})`}
// quầng sáng mượt: lõi sáng -> mờ dần -> tắt hẳn ở rìa
const glow=col=>tex(128,(g,s)=>{const r=g.createRadialGradient(64,64,0,64,64,64);r.addColorStop(0,rgba(col,1));r.addColorStop(.16,rgba(col,.74));r.addColorStop(.4,rgba(col,.28));r.addColorStop(.7,rgba(col,.07));r.addColorStop(1,rgba(col,0));g.fillStyle=r;g.fillRect(0,0,s,s)});
const softDot=glow('#fff');softDot.generateMipmaps=false;softDot.minFilter=THREE.LinearFilter;softDot.needsUpdate=true;
const heartDot=tex(128,(g,s)=>{const r=g.createRadialGradient(64,64,0,64,64,64);r.addColorStop(0,'rgba(255,255,255,1)');r.addColorStop(.30,'rgba(255,255,255,.92)');r.addColorStop(.52,'rgba(255,255,255,.38)');r.addColorStop(.76,'rgba(255,255,255,.06)');r.addColorStop(1,'rgba(255,255,255,0)');g.fillStyle=r;g.fillRect(0,0,s,s)});
heartDot.generateMipmaps=false;heartDot.minFilter=THREE.LinearFilter;heartDot.needsUpdate=true;
// sao lấp lánh: lõi sáng + tia chéo (dùng cho các ngôi sao sáng nhất trên nền trời)
const starFlare=(()=>{const c=document.createElement('canvas');c.width=c.height=32;const g=c.getContext('2d');
 const gr=g.createRadialGradient(16,16,0,16,16,16);gr.addColorStop(0,'rgba(255,255,255,1)');gr.addColorStop(.18,'rgba(255,255,255,.9)');gr.addColorStop(.4,'rgba(255,255,255,.28)');gr.addColorStop(.75,'rgba(255,255,255,.05)');gr.addColorStop(1,'rgba(255,255,255,0)');g.fillStyle=gr;g.fillRect(0,0,32,32);
 g.globalCompositeOperation='lighter';
 const ray=(x0,y0,x1,y1,w)=>{const lg=g.createLinearGradient(x0,y0,x1,y1);lg.addColorStop(0,'rgba(255,255,255,0)');lg.addColorStop(.5,'rgba(255,255,255,.95)');lg.addColorStop(1,'rgba(255,255,255,0)');g.strokeStyle=lg;g.lineWidth=w;g.beginPath();g.moveTo(x0,y0);g.lineTo(x1,y1);g.stroke()};
 ray(1,16,31,16,2);ray(16,1,16,31,2);ray(6.5,6.5,25.5,25.5,1.2);ray(25.5,6.5,6.5,25.5,1.2);
 g.globalCompositeOperation='source-over';const T=new THREE.CanvasTexture(c);T.generateMipmaps=false;T.minFilter=THREE.LinearFilter;return T})();
function points(n,pos,o){const a=new Float32Array(n*3);for(let i=0;i<n;i++)a.set(pos(),i*3);
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(a,3));
 return new THREE.Points(g,new THREE.PointsMaterial(Object.assign({transparent:true,depthWrite:false},o)))}
// hậu cảnh: bầu trời gradient sâu + dải ngân hà mờ + sao nhiều lớp lấp lánh + tinh vân
const skyTex=(()=>{const c=document.createElement('canvas');c.width=1024;c.height=512;const g=c.getContext('2d');
 const gr=g.createLinearGradient(0,0,0,512);gr.addColorStop(0,'#02030a');gr.addColorStop(.3,'#04050e');gr.addColorStop(.55,'#070812');gr.addColorStop(.75,'#090a14');gr.addColorStop(.9,'#0a0a12');gr.addColorStop(1,'#06060c');
 g.fillStyle=gr;g.fillRect(0,0,1024,512);g.globalCompositeOperation='lighter';
 // dải ngân hà mờ chạy ngang trời (teal / xanh / hổ phách / chàm như ảnh mẫu)
 for(const [x,y,rx,ry,col] of [[90,300,200,64,'rgba(60,150,140,.05)'],[330,278,230,70,'rgba(70,110,190,.05)'],[590,258,210,60,'rgba(180,140,80,.045)'],[840,286,200,66,'rgba(50,80,180,.05)'],[1000,300,150,60,'rgba(90,70,150,.04)']])for(const dx of [0,-1024,1024]){const gg=g.createRadialGradient(x+dx,y,0,x+dx,y,rx);gg.addColorStop(0,col);gg.addColorStop(1,'rgba(0,0,0,0)');g.save();g.translate(x+dx,y);g.scale(1,ry/rx);g.translate(-(x+dx),-y);g.fillStyle=gg;g.beginPath();g.arc(x+dx,y,rx,0,6.283);g.fill();g.restore()}
 // vài mảng màu tinh vân rất mờ
 for(const [x,y,r,col] of [[200,390,170,'rgba(40,100,180,.05)'],[520,410,190,'rgba(50,80,170,.05)'],[830,390,160,'rgba(140,100,50,.045)'],[60,110,150,'rgba(50,140,130,.05)'],[990,100,160,'rgba(80,60,140,.045)']]){const gg=g.createRadialGradient(x,y,0,x,y,r);gg.addColorStop(0,col);gg.addColorStop(1,'rgba(0,0,0,0)');g.fillStyle=gg;g.fillRect(x-r,y-r,r*2,r*2)}
 g.globalCompositeOperation='source-over';return new THREE.CanvasTexture(c)})();
const sky=new THREE.Mesh(new THREE.SphereGeometry(560,32,16),new THREE.MeshBasicMaterial({map:skyTex,side:THREE.BackSide,depthWrite:false}));sky.frustumCulled=false;scene.add(sky);
// các lớp sao nền (lấp lánh, trôi chậm): sao xa mịn + sao sáng + dải ngân hà + sao lớn
const bgTw=[];
function bgStars(n,r0,r1,size,op,pal,band,rot,map){n=Math.round(n*(GX_WEAK?.72:1));const g=new THREE.BufferGeometry(),P=new Float32Array(n*3),C=new Float32Array(n*3),B=new Float32Array(n*3),ph=new Float32Array(n),sp=new Float32Array(n),c=new THREE.Color(),v=new THREE.Vector3();
 const bn=band?band[0]:null,bs=band?band[1]:0;
 for(let i=0;i<n;i++){let tr=0;do{v.set(R()-.5,R()-.5,R()-.5);if(v.lengthSq()>1e-4)v.normalize()}while(bn&&Math.abs(v.x*bn[0]+v.y*bn[1]+v.z*bn[2])>bs&&++tr<30);const r=r0+R()*(r1-r0);P.set([v.x*r,v.y*r,v.z*r],i*3);c.set(pal[R()*pal.length|0]);const b=.7+R()*.3;B.set([c.r*b,c.g*b,c.b*b],i*3);C.set([c.r*b,c.g*b,c.b*b],i*3);ph[i]=R()*6.283;sp[i]=.35+R()*1.5}
 g.setAttribute('position',new THREE.BufferAttribute(P,3));g.setAttribute('color',new THREE.BufferAttribute(C,3));const p=new THREE.Points(g,new THREE.PointsMaterial({size,map:map||softDot,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,vertexColors:true,sizeAttenuation:false,opacity:0}));p.frustumCulled=false;scene.add(p);bgTw.push({p,B,ph,sp,n,op,rot})}
bgStars(2600,70,175,1.1,1,['#ffffff','#e8eeff','#dfe6ff','#fff6ea'],null,.0012);
bgStars(1800,55,150,2.6,1,['#ffffff','#dfe9ff','#fff0dc','#e8f0ff','#cfe0ff'],null,.0018);
bgStars(2800,70,165,1.0,1,['#ffffff','#e8eeff','#f0f2ff','#fff4e6'],[[.32,.86,.42],.1],.0012);
bgStars(650,60,140,4.0,1,['#ffffff','#e0eaff','#fff0d8','#f2e6ff'],null,.002);
bgStars(80,75,160,20,1,['#ffffff','#d6e6ff','#fff2dc','#ffe8f4'],null,.0022,starFlare);
// tinh vân: nhiều lớp mây màu mờ + quầng lớn phía sau thiên hà (trôi rất chậm)
const bgObjs=[];
[['#3fae94',-32,6,-30,34,.30],['#4f7fc8',-8,17,-32,30,.28],['#c8904a',28,14,-32,34,.28],['#3a4fc0',-20,-16,-28,36,.26],['#8a52c8',26,-6,-24,42,.26],['#2f8f86',8,-2,-26,30,.22],['#b05aa0',-12,-4,-26,30,.20],['#4a6cc0',-44,8,-42,52,.18],['#d09a52',38,10,-44,48,.16],['#3fae94',14,-24,-36,46,.16],['#8a52c8',-18,-20,-34,42,.16],['#c8904a',46,-6,-36,40,.14],['#2a3a9a',-6,-10,-52,90,.08],['#5a2a8a',8,6,-48,70,.07]].forEach(([c,x,y,z,s,a])=>{
 const m=new THREE.Sprite(new THREE.SpriteMaterial({map:glow(c),opacity:0,depthWrite:false,blending:THREE.AdditiveBlending}));m.position.set(x,y,z);m.scale.set(s,s*.7,1);m.userData={x,y,a,ph:R()*6.283};scene.add(m);bgObjs.push(m)});
// bụi thiên hà: màu chuyển mượt vòng quanh đĩa (hồng -> vàng -> mint -> lam -> tím -> hồng)
const galaxy=new THREE.Group();scene.add(galaxy);
let dustMat;
{
 const N=Math.round(6500*(GX_WEAK?.75:1)),g=new THREE.BufferGeometry(),P=new Float32Array(N*3),C=new Float32Array(N*3),col=new THREE.Color();
 for(let i=0;i<N;i++){const r=2.8+Math.pow(R(),1.55)*21.2,t=R()*6.283;
  P.set([Math.cos(t)*r,(R()-.5)*(.34+r*.045),Math.sin(t)*r],i*3);
  col.setHSL((.93+(t/6.283)*.84)%1,.55+R()*.15,.68+R()*.1);
  C.set([col.r,col.g,col.b],i*3)}
 g.setAttribute('position',new THREE.BufferAttribute(P,3));g.setAttribute('color',new THREE.BufferAttribute(C,3));
 dustMat=new THREE.PointsMaterial({size:4.4,map:softDot,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,vertexColors:true,sizeAttenuation:false,opacity:.85});
 const dust=new THREE.Points(g,dustMat);dust.frustumCulled=false;galaxy.add(dust);
}
// ảnh mẫu tự vẽ
const icons=['🌸','🌙','⭐','💌','🎀','🌷'],cols=['#ffd1e8','#cfe0ff','#fff0c2','#e6d1ff','#ffdcd1','#d1fff0'];
const RINGS=16,R0=21.6,GAP=1.35,STEP=3.2,slots=[];
for(let q=0;q<RINGS;q++){const rr=R0+q*GAP,c=Math.max(8,Math.round(2*Math.PI*rr/STEP)),st=Math.PI*2/c;
 for(let k=0;k<c;k++)slots.push({r:rr+(R()-.5)*1.7,a:k*st+(R()-.5)*st*.55,y:(R()-.5)*7})}
// hạ mặt phẳng sao xuống 1/4 dải cao từ ảnh thấp nhất đến ảnh cao nhất
let PY0=1e9,PY1=-1e9;slots.forEach(s=>{PY0=Math.min(PY0,s.y);PY1=Math.max(PY1,s.y)});
const BASE_Y=PY0+(PY1-PY0)/4;galaxy.position.y=BASE_Y;
// trái tim nhỏ đặt NẰM TRÊN mặt phẳng sao: đáy tim chạm đúng mặt phẳng, thân tim ở phía trên
const HSZ=1.45,HBASE=BASE_Y+1.885*HSZ,TARG_Y=HBASE;
const photoRing=new THREE.Group();scene.add(photoRing);
// vật liệu ảnh: bám cỡ theo khoảng cách như PointsMaterial, nhưng giới hạn cỡ tối đa khi ảnh tới sát camera
// (lúc camera lùi qua vòng ảnh: ảnh vẫn giữ nguyên độ sáng/độ đặc, chỉ không phóng to đè kín màn hình)
function photoMaterial(t){
 const u={map:{value:t},opacity:{value:0},color:{value:new THREE.Color(0xf5f5f5)},uSize:{value:3.0},uScale:{value:ren.domElement.height*.5},uMax:{value:(GX_WEAK?100:140)*DPR}};
 const m=new THREE.ShaderMaterial({uniforms:u,transparent:true,depthWrite:true,
  vertexShader:'uniform float uSize;uniform float uScale;uniform float uMax;varying float vZ;void main(){vec4 mv=modelViewMatrix*vec4(position,1.0);vZ=-mv.z;gl_PointSize=min(uSize*uScale/max(vZ,.5),uMax);gl_Position=projectionMatrix*mv;}',
  fragmentShader:'uniform sampler2D map;uniform float opacity;uniform vec3 color;varying float vZ;void main(){vec2 pg=gl_PointCoord;vec4 c=texture2D(map,vec2(pg.x,1.0-pg.y));float d=min(min(pg.x,1.0-pg.x),min(pg.y,1.0-pg.y));float rim=smoothstep(.062,0.0,d);float glow=smoothstep(.18,.02,d)*.26;vec3 col=c.rgb*color+vec3(1.0,.95,.99)*glow;col=mix(col,vec3(1.0,.985,1.0),rim*.9);float a=max(c.a,rim);gl_FragColor=vec4(col,a*opacity);}'
  });
 Object.defineProperty(m,'map',{get(){return u.map.value},set(v){u.map.value=v}});
 return m;
}
const defaultTextures=icons.map((e,i)=>tex(512,g=>{g.fillStyle=cols[i];g.fillRect(0,0,512,512);g.font='240px serif';g.textAlign='center';g.textBaseline='middle';g.fillText(e,256,286)}));
const customTexCache=new Map();
let photos=[],currentPhotoList=icons.map(()=>null),currentPhotoOpacity=0;
function loadCustomTex(src,onReady){
 if(customTexCache.has(src)){const c=customTexCache.get(src);if(c.tex)onReady(c.tex);else c.cbs.push(onReady);return}
 const entry={tex:null,cbs:[onReady]};customTexCache.set(src,entry);
 const im=new Image();
 im.onload=()=>{const t=tex(512,g=>{g.imageSmoothingQuality='high';g.drawImage(im,0,0,512,512)});entry.tex=t;for(const cb of entry.cbs)cb(t);entry.cbs.length=0};
 im.onerror=()=>{customTexCache.delete(src)};
 im.src=src;
}
function extractPhotoList(map){
 const list=[];
 for(let i=0;i<icons.length;i++){const v=map?(map[i]!==undefined?map[i]:map[String(i)]):null;list.push(typeof v==='string'&&v?v:null)}
 if(map&&typeof map==='object'){
  const extras=Object.keys(map).filter(k=>/^\d+$/.test(k)&&Number(k)>=icons.length&&typeof map[k]==='string'&&map[k]).sort((a,b)=>Number(a)-Number(b));
  for(const k of extras)list.push(map[k]);
 }
 return list;
}
function rebuildPhotoRing(list){
 currentPhotoList=list.slice();
 for(const p of photos){photoRing.remove(p);try{p.geometry.dispose();p.material.dispose()}catch(_){}}
 photos=[];
 const M=Math.max(icons.length,list.length);
 for(let i=0;i<M;i++){
  const src=list[i]||null,defTex=defaultTextures[i%icons.length];
  const mine=slots.filter((_,k)=>k%M===i);
  const pts=mine.length?mine:[slots[i%slots.length]];
  const arr=new Float32Array(pts.length*3);
  pts.forEach((s,k)=>{arr[k*3]=Math.cos(s.a)*s.r;arr[k*3+1]=s.y;arr[k*3+2]=Math.sin(s.a)*s.r});
  const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.BufferAttribute(arr,3));
  const cached=src?customTexCache.get(src):null;
  const mat=photoMaterial(cached&&cached.tex?cached.tex:defTex);
  mat.uniforms.opacity.value=currentPhotoOpacity;
  const p=new THREE.Points(geo,mat);p.renderOrder=2;photoRing.add(p);photos.push(p);
  if(src&&!(cached&&cached.tex)){loadCustomTex(src,t=>{if(currentPhotoList[i]===src&&p.material===mat)p.material.map=t})}
 }
}
rebuildPhotoRing(icons.map(()=>null));
// mặt phẳng sao: từ bán kính trái tim tới sát vòng ảnh gần nhất
const starR0=4.5,starR1=20.1,starField=[];
function makeStars(n,sizeCss,opacity,sp0,sp1){n=Math.round(n*(GX_WEAK?.75:1));
 const g=new THREE.BufferGeometry(),P=new Float32Array(n*3),C=new Float32Array(n*3),base=new Float32Array(n*3),ph=new Float32Array(n),sp=new Float32Array(n);
 const pal=['#ffffff','#ffffff','#ffffff','#fff3fa','#ffe0ee','#e6f0ff','#e9dcff','#fff3d9'],c=new THREE.Color();
 for(let i=0;i<n;i++){
  const r=Math.sqrt(starR0*starR0+R()*(starR1*starR1-starR0*starR0)),a=R()*6.283,y=BASE_Y+(R()-.5)*.14;
  P.set([Math.cos(a)*r,y,Math.sin(a)*r],i*3);
  c.set(pal[R()*pal.length|0]);const b=.7+R()*.3;base.set([c.r*b,c.g*b,c.b*b],i*3);C.set([c.r*b,c.g*b,c.b*b],i*3);
  ph[i]=R()*6.283;sp[i]=sp0+R()*(sp1-sp0);
 }
 g.setAttribute('position',new THREE.BufferAttribute(P,3));g.setAttribute('color',new THREE.BufferAttribute(C,3));
 const p=new THREE.Points(g,new THREE.PointsMaterial({size:sizeCss,map:softDot,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,vertexColors:true,sizeAttenuation:false,opacity:0}));
 p.frustumCulled=false;scene.add(p);starField.push({p,base,ph,sp,opacity});
}
makeStars(1900,3.8,.9,.7,2.4);
makeStars(320,6.4,.95,.35,1.2);
// trái tim hội tụ từ các chấm hồng, gradient hồng mượt từ đáy lên đỉnh
const heart=new THREE.Group();scene.add(heart);
// Bộ che chiều sâu tàng hình (colorWrite: false, side: BackSide, renderOrder: 1): chặn toàn bộ vòng ảnh phía sau
// mà không tạo lớp phủ bề mặt lên trái tim; mọi chấm hồng 3D phía trước mặt sau đều hiển thị nguyên vẹn.
const heartOccluder=(()=>{
 const seg=72,prof=[];
 for(let j=0;j<5;j++)prof.push([j/5*Math.sqrt(.58),1]);
 for(let j=0;j<=12;j++){const zn=1-2*j/12;prof.push([Math.sqrt(1-zn*zn*.42),zn])}
 for(let j=1;j<=5;j++)prof.push([(1-j/5)*Math.sqrt(.58),-1]);
 const pos=[],idx=[],stride=seg+1;
 for(let j=0;j<prof.length;j++){
  const [sc,zn]=prof[j],w=sc*.992,z=zn*1.42;
  for(let i=0;i<=seg;i++){
   const t=i/seg*6.2831853;
   pos.push(16.8*Math.pow(Math.sin(t),3)*.13*w,(13*Math.cos(t)-5*Math.cos(2*t)-2*Math.cos(3*t)-Math.cos(4*t)+2.5)*.13*w,z);
  }
 }
 for(let j=0;j<prof.length-1;j++)for(let i=0;i<seg;i++){const a=j*stride+i,b=a+1,c=a+stride,d=c+1;idx.push(a,b,c,b,d,c)}
 const geo=new THREE.BufferGeometry();
 geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
 geo.setIndex(idx);
 const m=new THREE.Mesh(geo,new THREE.MeshBasicMaterial({color:0x000000,transparent:true,opacity:1,colorWrite:false,depthWrite:true,depthTest:true,side:THREE.BackSide}));
 m.renderOrder=1;m.visible=false;heart.add(m);return m;
})();
const sh=new THREE.Shape();sh.moveTo(0,-1.6);sh.bezierCurveTo(-3,.4,-1.6,2.4,0,1);sh.bezierCurveTo(1.6,2.4,3,.4,0,-1.6);
const hg=new THREE.ExtrudeGeometry(sh,{depth:.3,bevelSize:.3,bevelThickness:.35,bevelSegments:6,curveSegments:32});hg.center();
// lấy mẫu theo độ dài cung để hạt rải đều (không dồn thành đốm trắng ở chẽ tim)
const hpSpeed=t=>{const x=48*Math.pow(Math.sin(t),2)*Math.cos(t),y=-13*Math.sin(t)+10*Math.sin(2*t)+6*Math.sin(3*t)+4*Math.sin(4*t);return Math.hypot(x,y)};
let HPMAX=0;for(let i=0;i<720;i++)HPMAX=Math.max(HPMAX,hpSpeed(i/720*6.283));
const hp=(k)=>{let t=0;for(let n=0;n<24;n++){t=R()*6.283;if(R()*HPMAX<hpSpeed(t))break}
 const z=(R()-.5)*2,w=Math.sqrt(1-z*z*.42);return[16.8*Math.pow(Math.sin(t),3)*.13*k*w,(13*Math.cos(t)-5*Math.cos(2*t)-2*Math.cos(3*t)-Math.cos(4*t)+2.5)*.13*k*w,z*1.35*k]};
const H={p:[],done:false};
function converge(p,starts,dmax){const A=p.geometry.attributes.position.array,n=A.length/3;p.userData.tgt=A.slice();const D=new Float32Array(n);for(let i=0;i<n;i++)D[i]=R()*dmax;p.userData.st=starts;p.userData.dl=D;A.set(starts);p.frustumCulled=false;H.p.push(p)}
function heartLayer(n,e,size,op,colorFn,blend,dotMap){
 const p=points(n,()=>hp(Math.pow(R(),e)),{size,map:dotMap||heartDot,transparent:true,depthWrite:false,blending:blend||THREE.AdditiveBlending,vertexColors:true,opacity:0});
 const A=p.geometry.attributes.position.array,m=A.length,C=new Float32Array(m),c=new THREE.Color();
 for(let i=0;i<n;i++){const k=i*3;colorFn(A[k+1],c);C[k]=c.r;C[k+1]=c.g;C[k+2]=c.b}
 p.geometry.setAttribute('color',new THREE.BufferAttribute(C,3));
 const S=new Float32Array(m);for(let i=0;i<n;i++){const v=new THREE.Vector3(R()-.5,R()-.5,R()-.5).setLength(3.0+R()*6.0);S.set([v.x,v.y,v.z],i*3)}
 converge(p,S,.45);p.userData.baseOp=op;p.userData.baseSize=size;heart.add(p);return p;
}
const HKG=GX_WEAK?.68:1;
// Trái tim tạo hình hoàn toàn từ hàng chục nghìn chấm hồng rõ nét (khối hồng 3D + viền chấm hồng + chấm lấp lánh)
const heartPink=heartLayer(Math.round(16500*HKG),.40,.23,.23,(y,c)=>{const q=clamp((y+1.25)/2.25,0,1);c.setHSL(.945-.02*q,.92,.52+.12*q+(R()-.5)*.04)});
const heartRim=heartLayer(Math.round(8500*HKG),.06,.19,.38,(y,c)=>{const q=clamp((y+1.25)/2.25,0,1);c.setHSL(.94-.025*q,.94,.58+.14*q+(R()-.5)*.05)});
const heartSpark=heartLayer(Math.round(3500*HKG),.06,.14,.56,(y,c)=>{const q=clamp((y+1.25)/2.25,0,1);c.setHSL(.935,.50+.25*q,.76+.12*q+(R()-.5)*.04)});
const heartLayers=[heartPink,heartRim,heartSpark];
heartLayers.forEach(l=>{l.renderOrder=4});
// dây quấn vàng, hội tụ từ các chấm trắng cùng thời điểm với tim
const ring=new THREE.Group(),lg=new THREE.TorusGeometry(.085,.02,8,20),lm=new THREE.MeshPhongMaterial({color:0xffffff,emissive:0x9a9ab8,shininess:170,transparent:true,opacity:0,depthWrite:false});
for(let i=0;i<114;i++){const a=i/114*6.283,l=new THREE.Mesh(lg,lm);l.position.set(Math.cos(a)*2.6,Math.sin(a)*2.6,0);l.rotation.order='ZYX';l.rotation.set(i%2?1.571:0,0,a+1.571);l.scale.x=1.35;ring.add(l)}
ring.rotation.set(1.85,.35,0);heart.add(ring);
const ring2=ring.clone();ring2.rotation.set(1.3,-.45,0);ring2.scale.setScalar(1.15);heart.add(ring2);
ring.traverse(o=>{if(o.isMesh)o.renderOrder=5});ring2.traverse(o=>{if(o.isMesh)o.renderOrder=5});
let chainDots;
{
 const tgt=[],Pp=new THREE.Vector3(),Q=new THREE.Quaternion(),E=new THREE.Euler(),sc=new THREE.Vector3(1.35,1,1),v=new THREE.Vector3();
 for(let i=0;i<114;i++){const a=i/114*6.283;E.set(i%2?1.571:0,0,a+1.571,'ZYX');Q.setFromEuler(E);Pp.set(Math.cos(a)*2.6,Math.sin(a)*2.6,0);
  for(let j=0;j<8;j++){const f=j/8*6.283;v.set(Math.cos(f)*.085,Math.sin(f)*.085,0).multiply(sc).applyQuaternion(Q).add(Pp);tgt.push(v.x,v.y,v.z)}}
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(Float32Array.from(tgt),3));
 const m=new THREE.PointsMaterial({size:2.6,map:softDot,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,color:0xffffff,sizeAttenuation:false,opacity:0});
 chainDots=new THREE.Points(g,m);chainDots.frustumCulled=false;chainDots.renderOrder=6;
 const S=new Float32Array(tgt.length);for(let i=0;i<tgt.length/3;i++){const vv=new THREE.Vector3(R()-.5,R()-.5,R()-.5).setLength(2.6+R()*5.5);S.set([vv.x,vv.y,vv.z],i*3)}
 converge(chainDots,S,.45);chainDots.userData.baseOp=1;ring.add(chainDots);
 const cd2=new THREE.Points(chainDots.geometry,chainDots.material);cd2.frustumCulled=false;cd2.renderOrder=6;ring2.add(cd2);
}
const halo=new THREE.Sprite(new THREE.SpriteMaterial({map:glow('#ff86c2'),opacity:0,depthWrite:false,blending:THREE.AdditiveBlending}));halo.scale.set(9,9,1);halo.renderOrder=3;heart.add(halo);
// quầng sáng ngoài rộng màu tím-hồng cho tim có chiều sâu (ánh sáng mềm hơn)
const haloW=new THREE.Sprite(new THREE.SpriteMaterial({map:glow('#a86bff'),opacity:0,depthWrite:false,blending:THREE.AdditiveBlending}));haloW.scale.set(15,15,1);haloW.renderOrder=3;heart.add(haloW);
// ánh sáng: nắng ấm chính + rim hồng + fill xanh tím → dây vàng lên khối, long lanh hơn
const light=new THREE.DirectionalLight(0xffe7c8,.95);light.position.set(4,7,9);scene.add(light);
const rimP=new THREE.DirectionalLight(0xff7fc6,.38);rimP.position.set(-6,3,-6);scene.add(rimP);
const rimB=new THREE.DirectionalLight(0x7fa8ff,.35);rimB.position.set(-4,-5,5);scene.add(rimB);
scene.add(new THREE.AmbientLight(0xffd6ea,.2),new THREE.HemisphereLight(0x9a80ff,0x331233,.32));
// điều khiển
const I={on:true,ct:null,b:0,re:0,bc:0};
let yaw=.30,pitch=.26,dist=20,beat=0,moved=0,pinch=0;const P=new Map(),el=ren.domElement;
const zoom=k=>dist=Math.max(8,Math.min(280,dist*k));
el.onpointerdown=e=>{P.set(e.pointerId,e);el.setPointerCapture(e.pointerId);moved=0;pinch=0};
el.onpointermove=e=>{const o=P.get(e.pointerId);if(!o)return;P.set(e.pointerId,e);moved+=Math.abs(e.clientX-o.clientX)+Math.abs(e.clientY-o.clientY);
 if(I.on&&moved>6)I.on=false;
 if(P.size===2){const[a,b]=[...P.values()],d=Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);if(pinch&&d)zoom(pinch/d);pinch=d}
 else{yaw-=(e.clientX-o.clientX)*.005;pitch=Math.max(-1.3,Math.min(1.3,pitch+(e.clientY-o.clientY)*.005))}};
el.onpointerup=e=>{P.delete(e.pointerId);pinch=0;if(moved<8)beat=1};
el.onpointercancel=e=>{P.delete(e.pointerId)};
el.onwheel=e=>{I.on=false;zoom(e.deltaY>0?1.08:.93)};
// Round 9: ảnh lấy từ localStorage (chỉnh ở trang riêng /quan-ly-anh); Thiên hà có nút "Thêm ảnh"
// Round 11 (rooms): nếu window.__NOEL_ROOM_PHOTOS__ (object/array 0..N, null = mặc định) có sẵn thì dùng
// ảnh của phòng thay localStorage; lead gọi __GALAXY_SET_PHOTOS__ khi join / photos_updated.
function applyPhotoMap(map){rebuildPhotoRing(extractPhotoList(map))}
(function initPhotos(){
 try{
  const rp=window.__NOEL_ROOM_PHOTOS__;
  if(rp){applyPhotoMap(rp);return}
  const map={};
  for(let i=0;i<icons.length;i++){const v=localStorage.getItem('anh'+i);if(v)map[i]=v}
  applyPhotoMap(map);
 }catch(e){}
})();
addEventListener('storage',ev=>{if(window.__NOEL_ROOM_PHOTOS__)return;const m=/^anh([0-5])$/.exec(ev.key||'');if(m){try{const map={};for(let i=0;i<icons.length;i++){const v=localStorage.getItem('anh'+i);if(v)map[i]=v}applyPhotoMap(map)}catch(e){}}});
window.__GALAXY_SET_PHOTOS__=function(map){try{applyPhotoMap(map||{})}catch(e){}return true};
// cỡ hạt cố định theo điểm ảnh: co giãn theo khung để độ sáng/độ phủ luôn cân bằng mọi kích thước màn hình
function applyPointSizes(){const US=clamp(Math.min(innerWidth,innerHeight)/720,.5,1.5),HS=clamp(innerHeight/720,.5,1.3);
 dustMat.size=4.4*US;starField[0].p.material.size=3.8*US;starField[1].p.material.size=6.4*US;chainDots.material.size=3.0*HS}
function size(){ren.setSize(innerWidth,innerHeight);cam.aspect=innerWidth/innerHeight;cam.updateProjectionMatrix();photos.forEach(p=>p.material.uniforms.uScale.value=ren.domElement.height*.5);applyPointSizes()}
addEventListener('resize',size);size();
// tim nhỏ bay lên từ giữa
const mini=Array.from({length:28},(_,i)=>{const m=new THREE.Mesh(hg,new THREE.MeshBasicMaterial({color:i%2?0xff7ab8:0xffc2e0,transparent:true}));m.userData={p:i/28,a:R()*6.283,r:2+R()*8};m.renderOrder=2;scene.add(m);return m});
const wave=new THREE.Mesh(new THREE.RingGeometry(.96,1,96),new THREE.MeshBasicMaterial({color:0xff9fd0,transparent:true,side:THREE.DoubleSide,depthWrite:false}));wave.rotation.x=-Math.PI/2;wave.position.y=BASE_Y+.05;wave.renderOrder=2;scene.add(wave);
const comp=new THREE.EffectComposer(ren);comp.addPass(new THREE.RenderPass(scene,cam));
comp.addPass(new THREE.UnrealBloomPass(new THREE.Vector2(innerWidth,innerHeight),.38,.42,.95));
// Round 11 (mobile): trên máy yếu composer (scene + bloom, bloom nửa res) chạy ở 1.0× CSS px thay vì 2× →
// 4× ít pixel hơn (390×844 thay vì 780×1688), bloom mips 195×422 thay vì 390×844; canvas vẫn 1.25× nên nét.
if(GX_WEAK){try{comp.setPixelRatio(Math.min(DPR,1.5))}catch(e){}}
const fit=()=>comp.setSize(innerWidth,innerHeight);addEventListener('resize',fit);fit();
// QA/perf hook (read-only): thông số renderer/composer của Thiên hà
window.__GALAXY_INFO__=()=>({weak:GX_WEAK,dpr:DPR,canvas:[ren.domElement.width,ren.domElement.height],composer:[comp.renderTarget1.width,comp.renderTarget1.height],calls:ren.info.render.calls,triangles:ren.info.render.triangles,points:ren.info.render.points,programs:ren.info.programs?ren.info.programs.length:-1,antialias:ren.getContextAttributes()?!!ren.getContextAttributes().antialias:null});
// sao băng
const stars=Array.from({length:4},()=>{const l=new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(),new THREE.Vector3(7,3,0)]),new THREE.LineBasicMaterial({color:0xcfe4ff,transparent:true,blending:THREE.AdditiveBlending}));l.userData={k:R(),y:0,z:0};scene.add(l);return l});
// pháo tim khi chạm
const fire=points(900,()=>hp(1),{size:.3,map:softDot,color:0xffb0d8,opacity:0,blending:THREE.AdditiveBlending});fire.position.y=HBASE;scene.add(fire);
// nhạc hộp tự tạo
let ac=null,timer=null,n=0;const notes=[523,659,784,988,880,784,659,587,523,698,880,1047,988,784,587,659];
const gxMusicBtn=document.getElementById('gx-m'); if(gxMusicBtn) gxMusicBtn.onclick=e=>{if(timer){clearInterval(timer);timer=null;e.target.textContent='Bật nhạc';return}
 ac=ac||new AudioContext();ac.resume();e.target.textContent='Tắt nhạc';
 timer=setInterval(()=>{const o=ac.createOscillator(),g=ac.createGain(),t=ac.currentTime;o.frequency.value=notes[n++%16];g.gain.setValueAtTime(.12,t);g.gain.exponentialRampToValueAtTime(.001,t+1.4);o.connect(g).connect(ac.destination);o.start(t);o.stop(t+1.5)},420)};
// đường đi camera tự động (mọi chuyển cảnh dùng smoothstep nên mượt, không giật):
// cận cảnh tim hội tụ -> đập lần đầu -> LÙI NGANG (không đổi độ cao) ra hết vòng ảnh
// -> CHÉO LÊN -> CHÉO XUỐNG về ngang tầm dải ảnh -> TIẾN NGANG (không độ cao) vào tâm tim
// (lúc đi ngang mắt camera ở ngang tầm dải ảnh ≈4.5 trên mặt phẳng sao nên thấy ảnh)
// -> đứng ở tâm tim, tim đập 5 lần -> mới bay lên góc đẹp nhất (trên cao, nhìn xuống toàn cảnh)
// h = độ cao camera so với tâm tim (không phải góc)
// MK: hệ số khoảng cách cho màn hẹp/dọc để "ra hết ảnh" vẫn thấy trọn vòng ảnh (màn ngang MK=1)
const MK=k=>Math.max(1,2.2*k-1.2);
// 5 nhịp CHẬM ở tâm tim, đặt ĐÚNG vào nhịp "thình" của tim (thud peaks t=1.3k+0.13 → 17.03 / 18.33 / 19.63 / 20.93 / 22.23)
// Mỗi nhịp MẶT PHẲNG SAO xoay 30° kéo dài SUỐT thời gian tới nhịp kế tiếp (1.3s) bằng smootherstep:
// vận tốc & gia tốc đều 0 ở hai đầu → chạm nhịp tới cực êm rồi nối tiếp luôn; 5 nhịp = 150°,
// xong đúng lúc (20.93s) camera bắt đầu bay lên (21.0s). Camera đứng yên ở tâm tim.
const BEATS=[17.03,18.33,19.63,20.93,22.23],PSTEP=Math.PI/6,BDUR=1.3;
function planeAt(tt){let a=0;for(let i=0;i<BEATS.length;i++)a+=smooth(clamp((tt-BEATS[i])/BDUR,0,1))*PSTEP;return a}
const CAM=[
 {t:0,   d:()=>20,  p:.26, y:.30},
 {t:5.2, d:()=>14.0,h:2.5, y:0},      // đập lần đầu, camera đúng vị trí ảnh ngang tầm dải ảnh
 {t:10.0,d:k=>96*Math.min(MK(k),1.8), h:2.5, y:.45}, // LÙI NGANG XA: lùi hẳn ra xa (16 vòng ảnh), ngang tầm dải ảnh — vòng ảnh + dải ngân hà thành dải ngang rộng
 {t:12.4,d:k=>64*Math.min(MK(k),1.8), h:k=>30*Math.min(MK(k),1.8), y:1.85}, // ZOOM LÊN CAO + vòng sang GÓC KHÁC (~105° so với lúc ra)
 {t:14.2,d:k=>44*Math.min(MK(k),1.6), h:2.5, y:2.90}, // HẠ XUỐNG phía góc mới (~166° so với lúc ra)
 {t:16.0,d:()=>13.4,h:2.5, y:3.24},   // TIẾN NGANG vào tâm tim từ góc mới (hút vào rồi nhả nhẹ như lò xo)
 {t:16.6,d:()=>14.0,h:2.5, y:3.30},   // dừng ở tâm tim
 {t:23.6,d:()=>14.0,h:2.5, y:3.30},   // đứng yên ở tâm tim: 5 nhịp tim chậm (17.03 / 18.33 / 19.63 / 20.93 / 22.23),
                                      // mỗi nhịp mặt phẳng xoay mềm 30° (tổng 150°), xong mới bay lên
 {t:24.8,d:k=>47*k, h:k=>35*k, y:2.60},         // bay lên cao + vòng quanh về phía trước
 {t:27.1,d:k=>102*k,p:.84, y:.08},              // góc cuối: từ trên cao nhìn xuống (cao vừa phải) — trọn 16 vòng ảnh + dải ngân hà + tim ở giữa
];
const CAM_END=27.1;
// Nội suy PCHIP (cubic đơn điệu) qua các mốc: không vượt đà nhưng vận tốc liên tục → camera "lướt" qua mốc, không dừng-khởi lại khô cứng
function pchSlopes(T,V){const n=T.length,h=[],s=[],m=new Array(n);for(let i=0;i<n-1;i++){h[i]=T[i+1]-T[i];s[i]=(V[i+1]-V[i])/h[i]}
 if(n===2){m[0]=m[1]=s[0];return m}
 for(let i=1;i<n-1;i++){if(s[i-1]*s[i]<=0)m[i]=0;else{const w1=2*h[i]+h[i-1],w2=h[i]+2*h[i-1];m[i]=(w1+w2)/(w1/s[i-1]+w2/s[i])}}
 const e=(h0,h1,s0,s1)=>{let d=((2*h0+h1)*s0-h0*s1)/(h0+h1);if(d*s0<=0)d=0;else if(s0*s1<=0&&Math.abs(d)>3*Math.abs(s0))d=3*s0;return d};
 m[0]=e(h[0],h[1],s[0],s[1]);m[n-1]=e(h[n-2],h[n-3],s[n-2],s[n-3]);return m}
let _camK=null,_cam=null;
function camSetup(K){if(_camK===K)return _cam;const f=x=>typeof x==='function'?x(K):x;
 const T=CAM.map(k=>k.t),D=CAM.map(k=>f(k.d)),H=CAM.map(k=>k.h!=null?f(k.h):Math.sin(k.p)*f(k.d)),Y=CAM.map(k=>k.y);
 _camK=K;_cam={T,D,H,Y,MD:pchSlopes(T,D),MH:pchSlopes(T,H),MY:pchSlopes(T,Y)};return _cam}
function pcEv(T,V,M,t){const n=T.length;if(t<=T[0])return V[0];if(t>=T[n-1])return V[n-1];let i=0;while(i<n-2&&t>=T[i+1])i++;
 const h=T[i+1]-T[i],u=(t-T[i])/h,u2=u*u,u3=u2*u;
 return (2*u3-3*u2+1)*V[i]+(u3-2*u2+u)*h*M[i]+(-2*u3+3*u2)*V[i+1]+(u3-u2)*h*M[i+1]}
function camAt(tt,K){const c=camSetup(K);const d=pcEv(c.T,c.D,c.MD,tt),h=pcEv(c.T,c.H,c.MH,tt),y=pcEv(c.T,c.Y,c.MY,tt);
 return {d,p:Math.asin(clamp(h/Math.max(d,1e-3),-1,1)),y}}
let t0=null,spin=0,lastT=null,fl=0,gxFrames=0;
function galaxyStep(now){
 const t=(now||0)/1000;
 if(t0===null)t0=t;if(now&&!I.re){I.re=1;t0=t}
 if(lastT===null)lastT=t;const dt=Math.min(.06,Math.max(0,t-lastT));lastT=t;
 const twNow=!GX_WEAK||((gxFrames++&1)===0);
 const tt=Math.max(0,t-t0),hv=clamp(tt/5.2,0,1),c=(t%1.3)/1.3;
 // camera: quỹ đạo tự động + trôi vi mô kiểu tay cầm, nhấn theo nhịp tim.
 // KHÔNG nghiêng (roll/bank) gì cả: kéo chuột trái–phải chỉ xoay quanh trục đứng, khung hình luôn thẳng
 if(I.on){const ck=camAt(tt,Math.max(1,1/cam.aspect));dist=ck.d;pitch=ck.p;yaw=ck.y;if(tt>=CAM_END)I.on=false}
 fl+=((I.on?1:0)-fl)*Math.min(1,dt*4);                            // trôi vi mô, tắt dần khi người dùng tự điều khiển
 const fYaw=(Math.sin(t*.41+.2)*.015+Math.sin(t*1.07)*.007)*fl;
 const fUp=(Math.sin(t*.71+.7)*.12+Math.sin(t*1.49)*.04)*fl;
 const fTx=(Math.sin(t*.37)*.13+Math.sin(t*.93+1.1)*.05)*fl;
 const fTz=(Math.cos(t*.43)*.13+Math.sin(t*.81+.6)*.045)*fl;
 const dd=dist*(1-.022*beat),yy=yaw+fYaw;                         // mỗi nhịp đập: hút nhẹ vào tim + nảy lên chút
 cam.position.set(Math.sin(yy)*Math.cos(pitch)*dd,TARG_Y+Math.sin(pitch)*dist+fUp+.05*beat,Math.cos(yy)*Math.cos(pitch)*dd);
 cam.lookAt(fTx,TARG_Y+fUp*.3,fTz);                                // lookAt + up=(0,1,0): camera luôn thẳng, không roll
 const fv=55-1.4*beat;if(Math.abs(cam.fov-fv)>.001){cam.fov=fv;cam.updateProjectionMatrix()}
 // xoay chậm dần khi cam tiến vào tim: ở ngoài xa xoay nhanh, càng vào gần tâm càng chậm
 spin+=dt*.30*Math.max(.05,Math.min(1,Math.pow((dist-8)/48,1.6)));
 // mở màn: thiên hà và vòng ảnh bung ra khi camera lùi rộng
 const g=smooth((tt-5.2)/3.2);galaxy.scale.setScalar(Math.max(.0001,g));galaxy.visible=g>0;
 const bgIntro=smooth(tt/2.6);bgObjs.forEach(o=>{const u=o.userData;o.material.opacity=u.a*(.42*bgIntro+.58*g);o.position.x=u.x+Math.sin(t*.06+u.ph)*2.4;o.position.y=u.y+Math.cos(t*.045+u.ph*1.7)*1.5});
 // sao nền: lấp lánh + trôi chậm; bầu trời quay rất chậm
 const starFade=smooth((tt-.2)/1.6);
 for(const L of bgTw){if(twNow){const a=L.p.geometry.attributes.color.array,b=L.B;for(let i=0;i<L.n;i++){const k=.6+.4*(.5+.5*Math.sin(t*L.sp[i]+L.ph[i])),j=i*3;a[j]=b[j]*k;a[j+1]=b[j+1]*k;a[j+2]=b[j+2]*k}L.p.geometry.attributes.color.needsUpdate=true}L.p.material.opacity=L.op*starFade;L.p.rotation.y=t*L.rot}
 sky.rotation.y=t*.004;
 // sao trên mặt phẳng: lấp lánh + mờ dần vào
 const sf=smooth((tt-.3)/2.4);
 for(const s of starField){if(twNow){const a=s.p.geometry.attributes.color.array,b=s.base,ph=s.ph,sp=s.sp,n=ph.length;for(let i=0;i<n;i++){const k=.55+.45*Math.sin(t*sp[i]+ph[i]),j=i*3;a[j]=b[j]*k;a[j+1]=b[j+1]*k;a[j+2]=b[j+2]*k}s.p.geometry.attributes.color.needsUpdate=true}s.p.material.opacity=s.opacity*sf}
 stars.forEach((l,i)=>{const u=l.userData,k=(t*.28+u.k+i*.25)%1;if(k<u.last||u.last===undefined){u.y=8+R()*25;u.z=-20-R()*30}u.last=k;l.position.set(60-k*120,u.y-k*25,u.z);l.material.opacity=Math.sin(k*3.14)});
 fire.scale.setScalar(1+(1-beat)*9);fire.material.opacity=beat;fire.rotation.y=t;
 // nhịp đập đôi: thình thịch — chỉ bắt đầu đập khi tim đã hội tụ đủ (tt>=5.2)
 const beatOn=smooth(clamp((tt-5.2)/.12,0,1));
 const thud=beatOn*(Math.exp(-Math.pow((c-.1)*16,2))+.6*Math.exp(-Math.pow((c-.32)*16,2)));
 beat*=Math.pow(.94,dt*60);heart.scale.setScalar(HSZ*(1+thud*.18+beat*.25));heart.position.y=HBASE+.06*(1+Math.sin(t*1.6));
 const hb=clamp(Math.pow(dist/14.0,.3),.60,1.55);
 heartLayers.forEach(l=>{l.material.size=l.userData.baseSize*hb});
 // tim luôn hướng MẶT về camera (billboard đầy đủ, kể cả khi camera ở góc cao nhìn xuống → luôn thấy rõ hình trái tim) + lắc nhẹ
 heart.quaternion.copy(cam.quaternion);heart.rotateY(Math.sin(t*.9)*.28);ring.rotation.z=t*1.2;ring2.rotation.z=-t*.9;halo.scale.setScalar(4.0+thud*1.4+beat*3.8);halo.material.opacity=Math.min(1,.10*hv*hv+beat*.18);
 haloW.material.opacity=Math.min(1,.035*hv*hv+thud*.07+beat*.09);haloW.scale.setScalar(10.5+thud*3+beat*6);
 wave.scale.setScalar(2+c*18);wave.material.opacity=.6*(1-c)*beatOn;
 const psw=planeAt(tt); // nền sao xoay mềm suốt 1.3s sau mỗi nhịp tim (30°/nhịp × 5 = 150°), không nghiêng
 galaxy.rotation.y=spin+psw;
 // vùng ảnh hiện mượt bằng mờ dần, giữ nguyên vị trí vòng nên không chồng chéo khi camera lùi
 photoRing.rotation.y=spin+psw;
 starField.forEach(s=>{s.p.rotation.y=psw});
 // vùng ảnh hiện mượt bằng mờ dần, giữ nguyên vị trí vòng nên không chồng chéo khi camera lùi
 const pf=smooth((tt-5.2)/2.6);currentPhotoOpacity=pf;photoRing.visible=pf>0;photos.forEach(p=>p.material.uniforms.opacity.value=pf);
 mini.forEach(m=>{const u=m.userData,k=(u.p+t*.09)%1,a=u.a+t*.5;m.position.set(Math.cos(a)*u.r*k,TARG_Y+k*14-1,Math.sin(a)*u.r*k);m.rotation.y=a*2;m.scale.setScalar(.22*Math.sin(k*3.14));m.material.opacity=1-k});
 // hội tụ: tim (chấm hồng) và dây quấn (chấm trắng) cùng lúc, cùng hv
 if(!H.done){H.p.forEach(p=>{const a=p.geometry.attributes.position,A=a.array,T=p.userData.tgt,S=p.userData.st,D=p.userData.dl,n=D.length;for(let i=0;i<n;i++){const u=Math.max(0,Math.min(1,(hv-D[i])/.55)),f=Math.pow(1-u,3),k=i*3,x=T[k]+(S[k]-T[k])*f,z=T[k+2]+(S[k+2]-T[k+2])*f,an=f*(3.2+D[i]*5),cs=Math.cos(an),sn=Math.sin(an);A[k]=x*cs-z*sn;A[k+1]=T[k+1]+(S[k+1]-T[k+1])*f;A[k+2]=x*sn+z*cs}a.needsUpdate=true});if(hv>=1)H.done=true}
 // mờ dần vào + bàn giao chấm trắng -> dây vàng mượt
 const introF=1-Math.pow(1-clamp(tt/1.1,0,1),3),settle=smooth((hv-.86)/.14);
 heartOccluder.visible=hv>=.82;
 heartLayers.forEach(l=>{l.material.opacity=l.userData.baseOp*introF});
 // Round 20: dây xích hội tụ bằng các đốm sáng trắng cùng nhịp tim; sau khi hội tụ vẫn giữ đốm trắng (glint) trên dây trắng
 const chainK=clamp(innerHeight/720,.7,1.3);
 chainDots.material.size=(3.0+1.8*(1-settle))*chainK;
 chainDots.material.opacity=.95*introF*(1-.35*settle);lm.opacity=.92*settle;
 // KHÔNG có cú nhấn/giật tự động theo nhịp nữa: tim chỉ đập tự nhiên (thud) và mặt phẳng xoay 30°/nhịp
 // (17.03 / 18.33 / 19.63 / 20.93 / 22.23s, kéo dài 1.3s tới nhịp kế). beat chỉ còn khi người dùng chạm tay vào tim.
 mini.forEach(m=>m.visible=tt>5.2);wave.visible=tt>5.2;stars.forEach(l=>l.visible=tt>8);
 comp.render();
  }


  // ===== Round 8 (game integration): gated loop, hidden prewarm, enter/reset, state, buttons =====
  let gxActive = false, gxWarming = false, gxWarmed = false, gxActivated = false;
  (function gxLoop(now) {
    requestAnimationFrame(gxLoop);
    if (!gxActive || gxWarming) return;
    // debug/QA: __GX_FREEZE_MS__ đóng băng cả timeline galaxy tại mốc ms (trùng với game.js) để chụp frame chính xác
    if (window.__GX_FREEZE_MS__ != null && t0 !== null) {
      galaxyStep((t0 + GX_START_T) * 1000 + Number(window.__GX_FREEZE_MS__));
      return;
    }
    galaxyStep(now);
  })(0);
  function gxResetTimeline() { t0 = null; lastT = null; I.re = 0; }
  function gxResetIntro() {
    H.done = false;
    for (const hp of H.p) {
      const a = hp.geometry.attributes.position, S = hp.userData.st;
      a.array.set(S); a.needsUpdate = true;
    }
    heartLayers.forEach((l) => { l.material.opacity = 0; }); heartOccluder.visible = false; chainDots.material.opacity = 0; lm.opacity = 0;
    photoRing.visible = false; currentPhotoOpacity = 0; photos.forEach((p) => { p.material.uniforms.opacity.value = 0; });
    mini.forEach((m2) => { m2.visible = false; }); wave.visible = false; stars.forEach((l) => { l.visible = false; });
    galaxy.visible = false; halo.material.opacity = 0; haloW.material.opacity = 0;
    beat = 0; spin = 0; I.on = true;
  }
  // Round 11: mốc timeline mà "cửa sổ Thiên hà" (vista) được chụp VÀ là mốc bắt đầu khi vào Thiên hà.
  // Trước đây vista chụp T=3.0 nhưng lúc vào lại chạy từ T=0 (sao còn mờ, tim chưa hội tụ, galaxy ẩn) →
  // lệch với ảnh vista, nhìn như màn đen/rỗng. Nay vào thẳng T=3.0 → frame đầu trùng khớp vista.
  const GX_START_T = 0.0;
  const GX_VISTA_T = 3.0;
  window.__GALAXY_START_T__ = GX_START_T;
  window.__GALAXY_VISTA_T__ = GX_VISTA_T;
  // Prewarm ẩn: chạy các mốc timeline để compile đủ shader (tim, vòng ảnh, chữ hạt, mini, sao băng...)
  // và chụp 1 khung Thiên hà (T=GX_START_T: trái tim hồng giữa sao) làm "cửa sổ Thiên hà" ở miệng hầm.
  function gxWarm() {
    if (gxWarmed) return;
    gxWarmed = true;
    gxWarming = true;
    const rootEl = document.getElementById('galaxy-root');
    const prevDisp = rootEl.style.display, prevVis = rootEl.style.visibility, prevOp = rootEl.style.opacity, prevPE = rootEl.style.pointerEvents;
    try {
      rootEl.style.display = 'block'; rootEl.style.visibility = 'hidden'; rootEl.style.opacity = '0'; rootEl.style.pointerEvents = 'none';
      const nowMs = performance.now();
      const Ts = [1.3, 3.0, 7.8, 11.6, 19.5, 25.5];
      for (const T of Ts) {
        I.re = 1; I.on = true; t0 = nowMs / 1000 - T; lastT = nowMs / 1000 - T + 0.016;
        galaxyStep(nowMs);
        if (T === GX_VISTA_T) {
          try { window.__GALAXY_VISTA_DATA__ = ren.domElement.toDataURL('image/jpeg', 0.9); }
          catch (e) { window.__GALAXY_VISTA_ERR__ = String(e && e.message || e); }
        }
      }
    } catch (e) { window.__GALAXY_WARM_ERR__ = String(e && e.stack || e); }
    gxResetIntro();
    gxWarming = false; gxActive = false; gxResetTimeline();
    rootEl.style.display = prevDisp; rootEl.style.visibility = prevVis; rootEl.style.opacity = prevOp; rootEl.style.pointerEvents = prevPE;
    if (typeof window.__GALAXY_VISTA_READY__ === 'function') {
      try { window.__GALAXY_VISTA_READY__(window.__GALAXY_VISTA_DATA__ || null); }
      catch (e) { window.__GALAXY_VISTA_ERR__ = String(e && e.message || e); }
    }
    window.__GALAXY_READY__ = true;
  }
  function gxEnter() {
    if (gxActivated) return false;
    if (!gxWarmed) { try { gxWarm(); } catch (e) { window.__GALAXY_WARM_ERR__ = String(e && e.stack || e); } }
    gxActivated = true;
    gxResetIntro();
    // Round 15: bắt đầu timeline tại GX_START_T (=0.0s) → thấy trọn các chấm hồng hội tụ như file gốc.
    // I.re=1 để galaxyStep giữ t0 này (không reset về now).
    I.on = true; I.re = 1; t0 = performance.now() / 1000 - GX_START_T; lastT = null;
    gxActive = true;
    /* Round 9: bỏ #quan-ly khỏi Thiên hà */
    return true;
  }
  window.__GALAXY_ENTER__ = gxEnter;
  window.__GALAXY_WARM__ = gxWarm;
  // game.js có thể đang chờ module này (reload giữa lúc ở Thiên hà): báo cho nó biết đã sẵn sàng.
  if (typeof window.__GALAXY_ON_BOOT__ === "function") {
    try { window.__GALAXY_ON_BOOT__(); } catch (e) { window.__GALAXY_ENTER_ERR__ = String(e && e.stack || e); }
  }
  window.__GALAXY_STATE__ = () => ({
    built: true, warmed: gxWarmed, activated: gxActivated, active: gxActive,
    t: (t0 === null ? 0 : Math.max(0, (lastT || 0) - t0))
  });
  const gxBackBtn = document.getElementById('gx-back');
  if (gxBackBtn) gxBackBtn.addEventListener('click', () => { if (typeof window.__NOEL_RESET_SESSION__ === 'function') window.__NOEL_RESET_SESSION__(); else location.reload(); });
  const gxAddBtn = document.getElementById('gx-add-photo');
  const gxPhotoInput = document.getElementById('gx-photo-input');
  let gxToastEl = document.getElementById('gx-photo-toast');
  let gxToastTimer = 0;
  function showGxToast(msg, isErr) {
    const rootEl = document.getElementById('galaxy-root');
    if (!rootEl) return;
    if (!gxToastEl) {
      gxToastEl = document.createElement('div');
      gxToastEl.id = 'gx-photo-toast';
      gxToastEl.setAttribute('role', 'status');
      rootEl.appendChild(gxToastEl);
    }
    gxToastEl.textContent = msg;
    gxToastEl.classList.toggle('err', !!isErr);
    gxToastEl.classList.add('on');
    clearTimeout(gxToastTimer);
    gxToastTimer = setTimeout(() => { if (gxToastEl) gxToastEl.classList.remove('on'); }, 3200);
  }
  if (gxAddBtn && gxPhotoInput) {
    gxAddBtn.addEventListener('click', () => {
      if (gxAddBtn.disabled) return;
      gxPhotoInput.click();
    });
    gxPhotoInput.addEventListener('change', async () => {
      const files = Array.from(gxPhotoInput.files || []).filter(Boolean);
      gxPhotoInput.value = '';
      if (!files.length) return;
      gxAddBtn.disabled = true;
      gxAddBtn.textContent = 'Đang nén…';
      const compressed = [];
      for (let idx = 0; idx < files.length; idx++) {
        gxAddBtn.textContent = files.length > 1 ? `Đang nén ${idx + 1}/${files.length}…` : 'Đang nén…';
        try {
          const res = await compressImageToJpegDataUrl(files[idx]);
          compressed.push(res.dataUrl);
        } catch (err) {
          showGxToast(err instanceof ImageError ? err.message : 'Không xử lý được ảnh đã chọn.', true);
        }
      }
      if (!compressed.length) {
        gxAddBtn.disabled = false;
        gxAddBtn.textContent = 'Thêm ảnh';
        return;
      }
      const apiBase = String(window.__NOEL_API_BASE__ || '').trim().replace(/\/+$/, '');
      const roomCode = window.__NOEL_ROOM__ && window.__NOEL_ROOM__.code ? String(window.__NOEL_ROOM__.code) : '';
      const photoKey = String(window.__NOEL_PHOTO_KEY__ || '');
      try {
        if (apiBase && roomCode && photoKey) {
          gxAddBtn.textContent = 'Đang tải…';
          const resp = await fetch(apiBase + '/api/rooms/' + encodeURIComponent(roomCode) + '/photos', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Photo-Key': photoKey },
            body: JSON.stringify({ photos: compressed }),
          });
          const data = await resp.json().catch(() => null);
          if (!resp.ok || !data || !data.photos) {
            throw new Error((data && data.message) || 'Không tải ảnh lên được.');
          }
          window.__NOEL_ROOM_PHOTOS__ = data.photos;
          applyPhotoMap(data.photos);
          showGxToast(`Đã thêm ${compressed.length} ảnh vào Thiên hà!`, false);
        } else {
          const cur = Object.assign({}, window.__NOEL_ROOM_PHOTOS__ || {});
          let maxIdx = icons.length - 1;
          for (const k of Object.keys(cur)) {
            if (/^\d+$/.test(k) && Number(k) > maxIdx && cur[k]) maxIdx = Number(k);
          }
          for (const url of compressed) cur[String(++maxIdx)] = url;
          window.__NOEL_ROOM_PHOTOS__ = cur;
          applyPhotoMap(cur);
          showGxToast(`Đã thêm ${compressed.length} ảnh vào Thiên hà!`, false);
        }
      } catch (err) {
        showGxToast((err && err.message) || 'Không thêm được ảnh.', true);
      } finally {
        gxAddBtn.disabled = false;
        gxAddBtn.textContent = 'Thêm ảnh';
      }
    });
  }
  // Tự prewarm ẩn sau khi boot (đang ở màn chọn, còn lâu mới tới hầm)
  setTimeout(function () { try { gxWarm(); } catch (e) { window.__GALAXY_WARM_ERR__ = String(e && e.stack || e); } }, 70);
  return true;

  } catch (e) {
    window.__GALAXY_BOOT_ERR__ = String(e && e.stack || e);
    throw e;
  }
};
})();
