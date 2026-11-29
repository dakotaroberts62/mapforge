import { chromium } from 'playwright-core';
import fs from 'fs';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage();
const draw = (size, maskable) => `(() => {
  const S=${size}, c=document.createElement('canvas'); c.width=c.height=S; const g=c.getContext('2d');
  const pad = ${maskable} ? S*0.18 : 0;
  g.fillStyle='#14100c'; g.fillRect(0,0,S,S);
  if(!${maskable}){ g.fillStyle='#14100c'; }
  const a=pad+S*0.08, w=S-2*a;
  // dungeon room (L shape) on parchment with dark outline
  const cell=w/6;
  const shape=[[0,0,4,3],[0,3,2,3],[4,1,2,3]];
  g.fillStyle='#050302';
  for(const [x,y,ww,hh] of shape){ g.fillRect(a+x*cell-S*0.025,a+y*cell-S*0.025,ww*cell+S*0.05,hh*cell+S*0.05); }
  g.fillStyle='#cdbd98';
  for(const [x,y,ww,hh] of shape){ g.fillRect(a+x*cell,a+y*cell,ww*cell,hh*cell); }
  g.strokeStyle='rgba(45,32,16,.45)'; g.lineWidth=Math.max(1,S*0.006);
  for(let i=0;i<=6;i++){ g.beginPath(); g.moveTo(a+i*cell,a); g.lineTo(a+i*cell,a+w); g.moveTo(a,a+i*cell); g.lineTo(a+w,a+i*cell); g.stroke(); }
  g.fillStyle='#14100c'; // carve non-room cells back to dark
  const inShape=(cx,cy)=>shape.some(([x,y,ww,hh])=>cx>=x&&cx<x+ww&&cy>=y&&cy<y+hh);
  for(let cy=0;cy<6;cy++)for(let cx=0;cx<6;cx++){ if(!inShape(cx,cy)){ g.fillStyle='#14100c'; g.fillRect(a+cx*cell-S*0.026,a+cy*cell-S*0.026,cell+S*0.052,cell+S*0.052);} }
  g.fillStyle='#cdbd98';
  for(const [x,y,ww,hh] of shape){ g.fillRect(a+x*cell,a+y*cell,ww*cell,hh*cell); }
  g.strokeStyle='rgba(45,32,16,.45)';
  for(const [x,y,ww,hh] of shape){ g.save(); g.beginPath(); g.rect(a+x*cell,a+y*cell,ww*cell,hh*cell); g.clip(); for(let i=0;i<=6;i++){ g.beginPath(); g.moveTo(a+i*cell,a); g.lineTo(a+i*cell,a+w); g.moveTo(a,a+i*cell); g.lineTo(a+w,a+i*cell); g.stroke(); } g.restore(); }
  // d20-ish hex token
  const cx=a+w*0.66, cy=a+w*0.62, r=w*0.2;
  g.fillStyle='rgba(0,0,0,.4)'; g.beginPath(); for(let i=0;i<6;i++){const t=Math.PI/6+i*Math.PI/3; g.lineTo(cx+S*0.012+Math.cos(t)*r, cy+S*0.016+Math.sin(t)*r);} g.fill();
  const gr=g.createLinearGradient(cx-r,cy-r,cx+r,cy+r); gr.addColorStop(0,'#e0482f'); gr.addColorStop(1,'#8e1d10');
  g.fillStyle=gr; g.strokeStyle='#1a0b08'; g.lineWidth=S*0.02; g.beginPath(); for(let i=0;i<6;i++){const t=Math.PI/6+i*Math.PI/3; g.lineTo(cx+Math.cos(t)*r, cy+Math.sin(t)*r);} g.closePath(); g.fill(); g.stroke();
  g.strokeStyle='rgba(255,230,200,.55)'; g.lineWidth=S*0.008; g.beginPath(); g.moveTo(cx,cy-r*0.9); g.lineTo(cx-r*0.78,cy+r*0.45); g.lineTo(cx+r*0.78,cy+r*0.45); g.closePath(); g.stroke();
  g.fillStyle='#fff3d6'; g.font='800 '+(r*0.8)+'px system-ui,sans-serif'; g.textAlign='center'; g.textBaseline='middle'; g.fillText('20',cx,cy+r*0.08);
  return c.toDataURL('image/png');
})()`;
for (const [name, size, mask] of [['icon-192', 192, false], ['icon-512', 512, false], ['icon-maskable-512', 512, true], ['apple-touch-icon', 180, false]]) {
  const url = await p.evaluate(draw(size, mask));
  fs.writeFileSync(`../icons/${name}.png`, Buffer.from(url.split(',')[1], 'base64'));
}
await b.close();
console.log('icons done');
