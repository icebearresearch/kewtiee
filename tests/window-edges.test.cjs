const test = require("node:test");
const assert = require("node:assert/strict");
const { chooseEdge } = require("../desktop/window-edges.cjs");
const { Pet } = require("../static/pet-engine.js");

const primary = {left:0, top:0, width:1920, height:1040, scaleFactor:1};
const second = {left:-1280, top:0, width:1280, height:900, scaleFactor:1.5};
const screen = {
  getDisplayNearestPoint: p => p.x < 0 ? second : primary,
  dipToScreenPoint: p => p.x < 0 ? {x:p.x*1.5, y:p.y*1.5} : p,
  screenToDipPoint: p => p.x < 0 ? {x:p.x/1.5, y:p.y/1.5} : p
};
const near = {mode:"near", id:0, x:400, y:300, pointerY:250, fraction:.5};
function choose(rows, query = {}) {
  return chooseEdge(rows, {...near,...query}, screen, x=>x);
}
const row = (id, l, t, r) => [id,l,t,r,[[l,r]]];

test("snap only to an exposed edge with room for the entire Yuki overlay",()=>{
  assert.equal(choose([row(1,100,300,700)]).y,90);
  assert.equal(choose([row(1,100,250,700)]).y,40);
  assert.equal(choose([row(1,100,200,700)],{pointerY:200}),null);
  assert.equal(choose([[1,100,300,700,[[100,250],[520,700]]]]),null);
  assert.equal(choose([row(1,100,400,700)]),null);
});
test("keep the same fractional seat through a resize and a 150% monitor change",()=>{
  const seat=choose([row(1,100,300,700)]);
  const moved=choose([row(1,-1500,540,-300)],{...seat,mode:"follow"});
  assert.equal(moved.x,-710);
  assert.equal(moved.y,150);
  assert.equal(moved.fraction,.5);
  const direct=choose([row(1,-1500,540,-300)],{x:-600,y:360});
  assert.equal(direct.x,moved.x);
  assert.equal(direct.y,moved.y);
});
test("hop excludes the current window, hidden spans and other displays",()=>{
  const rows=[row(1,100,300,700),row(2,-1500,540,-300),row(3,800,380,1200)];
  assert.equal(choose(rows,{mode:"hop",id:1}).id,3);
  assert.equal(choose(rows.slice(0,2),{mode:"hop",id:1}),null);
});
test("sitting, touch, re-grab, drops and home keep consistent coordinates",()=>{
  const pet=new Pet("yuki",primary);
  const attach=()=>{pet.edge=choose([row(1,100,300,700)]);pet.y=pet.edge.y;pet.enter("sit");};
  attach();
  pet.react("headpat");
  for(let i=0;i<150;i++)pet.update(1000/60);
  assert.equal(pet.state,"sit");
  assert.equal(pet.displayY,90);
  pet.pointerDown(pet.x+110,pet.displayY+120,"body");
  pet.pointerMove(pet.x+140,pet.displayY+140);
  assert.equal(pet.edge,null);
  assert.equal(pet.y,110);
  pet.pointerUp();
  assert.equal(pet.state,"fall");
  attach();
  pet.sit();
  assert.equal(pet.state,"fall");
  attach();
  pet.home();
  assert.equal(pet.edge,null);
  assert.equal(pet.displayY,pet.floor);
  attach();
  pet.reducedMotion=true;
  pet.drop();
  assert.equal(pet.state,"land");
  assert.equal(pet.displayY,pet.floor);
});
