"use strict";

// Each grid cell holds forward and reverse motion measured between two
// independently drawn cels. Work at 2x resolution with premultiplied alpha.
const yukiMotion = (() => {
  const size = 440, grid = 110, stride = size * 4, row = grid * 4;
  let data, pairs, loading;
  async function load() {
    if (loading) return loading;
    loading = (async () => {
      const file = await fetch("/cels/yuki/flow.bin");
      if (!file.ok) throw new Error("Missing motion data");
      const stream = file.body.pipeThrough(new DecompressionStream("gzip"));
      const buffer = await new Response(stream).arrayBuffer();
      const length = new DataView(buffer).getUint32(0, true);
      pairs = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length)));
      data = new Int8Array(buffer, 4 + length);
    })();
    return loading;
  }
  const surface = document.createElement("canvas");
  surface.width = surface.height = size;
  const paint = surface.getContext("2d", { willReadFrequently: true });
  const out = paint.createImageData(size, size);
  const cache = new Map();
  // Keep one repeating clip. A blink or a one-shot reaction can play
  // without forcing the next idle cycle to recompute every in-between.
  const loopCache = new Map();
  let cachedClip;
  function pixels(clip, name, index, store = cache, key = name + index) {
    if (store.has(key)) return store.get(key);
    const [x, y, w, h, anchor] = clip.frames[index], s = clip.scale * 2;
    paint.clearRect(0, 0, size, size);
    paint.drawImage(clip.texture, x, y, w, h, 220 - anchor*s, 428 - h*s, w*s, h*s);
    if (name === "lower" && index === 8) {
      paint.save();
      paint.scale(2,2);
      dryEyes(paint,clip);
      revealLap(paint,clip,1);
      paint.restore();
    }
    const rgba = paint.getImageData(0, 0, size, size).data;
    for (let i = 0; i < rgba.length; i += 4) {
      const a = rgba[i+3] / 255;
      rgba[i] *= a; rgba[i+1] *= a; rgba[i+2] *= a;
    }
    if (store.size >= 4) store.delete(store.keys().next().value);
    store.set(key, rgba);
    return rgba;
  }
  function bilinear(buffer, p, step, down, x, y) {
    const a = buffer[p] + x * (buffer[p+step] - buffer[p]);
    const b = buffer[p+down] + x * (buffer[p+down+step] - buffer[p+down]);
    return a + (b-a)*y;
  }
  // Find the source of a point at time t, inverting motion on the smaller
  // grid. A consistency check reduces ghosting at disocclusions.
  const map = new Float32Array(grid * grid * 5);
  // The eye remains still while the glass moves over it. Track the centre
  // of its rim explicitly so optical flow cannot latch onto the glasses.
  const lenses = {
    study: [[110,126],[110,112],[107,99],[99,84],[98,69],[90,67],[81,68],[85,77],[86,94],[97,111]],
    "sit-study": [[109,146],[109,134],[106,122],[105,114],[97,94],[88,94],[82,94],[85,106],[87,116],[108,144]]
  };
  function project(offset, t, name, from, to, top) {
    const lens = lenses[name]?.[from];
    const tx = lens ? lenses[name][to][0] - lens[0] : 0;
    const ty = lens ? lenses[name][to][1] - lens[1] : 0;
    const radius = name === "study" ? 16 : 14;
    const first = Math.max(0, (top >> 2) - 1);
    for (let j = first, k = first*grid*5; j < grid; j++) for (let i = 0; i < grid; i++) {
      let u = 0, v = 0, dx = 0, dy = 0, err = 0;
      for (let n = 0; n < 2; n++) {
        const f = n ? 1 - t : t;
        u = v = 0;
        for (let pass = 0; pass < 3; pass++) {
          const x = Math.max(0, Math.min(grid - 1.001, i - f*u/4));
          const y = Math.max(0, Math.min(grid - 1.001, j - f*v/4));
          const p = offset + (x|0)*4 + (y|0)*row + n*2;
          u = bilinear(data, p, 4, row, x-(x|0), y-(y|0)) * .5;
          v = bilinear(data, p+1, 4, row, x-(x|0), y-(y|0)) * .5;
        }
        if (!n) { dx = u; dy = v; }
      }
      err = Math.min(1, ((dx+u)**2 + (dy+v)**2) / 25);
      let vx = dx*(1-t) - u*t, vy = dy*(1-t) - v*t;
      if (lens) {
        const x = 2*i + 1 - lens[0] - t*tx, y = 2*j + 1 - lens[1] - t*ty;
        const lock = Math.min(1, Math.max(0, (radius + 6 - Math.sqrt(x*x+y*y)) / 6));
        vx += (2*tx - vx)*lock;
        vy += (2*ty - vy)*lock;
      }
      map[k++] = -t*vx; map[k++] = -t*vy;
      map[k++] = (1-t)*vx; map[k++] = (1-t)*vy;
      map[k++] = t + err * (t*t*(3-2*t) - t);
    }
  }
  // Elbow and palm centres in the same 220px space as the sprite.
  // A cuff crossing a skirt or cheek has no stable optical match. Guide
  // both drawings to the same moving wrist and reveal the background
  // from whichever drawing has already cleared that part of the path.
  const arms = {
    fall: { 10: [[88, 99, 65, 88], [151, 94, 173, 77]] },
    recover: {
      2: [[98,137,78,141], [152,141,169,138]],
      3: [[92,174,75,194], [143,170,159,185]],
      4: [[98,169,103,181], [130,169,128,181]],
      11: [[104,169,105,187], [133,168,132,187]],
      12: [[104,186,106,208], [130,186,130,208]],
      13: [[103,187,102,209], [125,187,126,209]],
      14: [[104,171,110,188], [125,171,122,188]],
      15: [[107,168,111,188], [127,168,125,188]],
      16: [[104,171,105,188], [136,159,135,174]],
      17: [[103,146,107,165], [128,143,126,162]],
      18: [[102,132,109,151], [128,132,125,151]],
      19: [[104,129,112,142], [124,129,117,141]]
    },
    land: {
      0: [[81, 113, 57, 116], [158, 109, 180, 105]],
      6: [[100,163,94,184], [154,162,162,182]],
      7: [[105,164,111,177], [154,164,148,177]],
      14: [[99,139,103,138], [151,138,159,137]],
      15: [[98,135,78,142], [151,131,172,132]],
      19: [[99,143,93,164], [148,143,153,164]]
    },
    idle: { 0: [[98,137,110,151], [122,137,115,151]] }
  };
  function guideArm(a, b, t, bowX, bowY, separate) {
    const arc = 4*t*(1-t);
    const ex = a[0] + t*(b[0]-a[0]), ey = a[1] + t*(b[1]-a[1]);
    const px = a[2] + t*(b[2]-a[2]) + bowX*arc;
    const py = a[3] + t*(b[3]-a[3]) + bowY*arc;
    const dx = px-ex, dy = py-ey, norm = Math.max(1, dx*dx + dy*dy);
    const left = Math.min(a[0],b[0],a[2],b[2],px) - 18;
    const right = Math.max(a[0],b[0],a[2],b[2],px) + 18;
    const top = Math.min(a[1],b[1],a[3],b[3],py) - 18;
    const bottom = Math.min(218, Math.max(a[1],b[1],a[3],b[3],py) + 18);
    for (let j = top >> 1; j <= bottom/2; j++) for (let i = left >> 1; i <= right/2; i++) {
      const x = 2*i + .75, y = 2*j + .75, k = (j*grid+i)*5;
      const u = Math.max(0, Math.min(1, ((x-ex)*dx+(y-ey)*dy)/norm));
      const cx = ex + u*dx, cy = ey + u*dy;
      const distance = Math.sqrt((x-cx)**2 + (y-cy)**2);
      const hand = Math.sqrt((x-px)**2 + (y-py)**2);
      const grip = Math.min(1, Math.max(0, (14 - hand)/6));
      const weight = Math.max(grip, Math.min(1, Math.max(0, (15-distance)/6)));
      const part = u + (1-u)*grip;
      const ox = ex + part*dx, oy = ey + part*dy;
      const ax = x+map[k]/2, ay = y+map[k+1]/2;
      const bx = x+map[k+2]/2, by = y+map[k+3]/2;
      const old = Math.max(0, Math.min(1, (16-Math.sqrt((ax-a[2])**2 + (ay-a[3])**2))/7));
      const next = Math.max(0, Math.min(1, (16-Math.sqrt((bx-b[2])**2 + (by-b[3])**2))/7));

      const reveal = Math.min(1, arc*2) * (separate ? 1 : 1-weight);
      map[k+4] = Math.max(0, Math.min(1, map[k+4] + reveal*(old*(1-t) - next*t)));
      if (separate || !weight) continue;
      map[k]   += weight*(2*(a[0] + part*(a[2]-a[0]) - ox) - map[k]);
      map[k+1] += weight*(2*(a[1] + part*(a[3]-a[1]) - oy) - map[k+1]);
      map[k+2] += weight*(2*(b[0] + part*(b[2]-b[0]) - ox) - map[k+2]);
      map[k+3] += weight*(2*(b[1] + part*(b[3]-b[1]) - oy) - map[k+3]);
      map[k+4] += weight*(t - map[k+4]);
      // Keep the edge of a moving palm from stretching the skirt, bag
      // or cheek all the way across the gap between drawings.
      if (weight < .99) {
        const da = (map[k]**2 + map[k+1]**2);
        const db = (map[k+2]**2 + map[k+3]**2);
        if (Math.max(da, db) > 900)
          map[k+4] += ((da < db ? 0 : 1) - map[k+4]) * (1-weight);
      }
    }
  }
  function guideHands(name, from, to, t) {
    if (name !== "land" && name !== "recover" && !name.includes("/")) return;
    if (name === "recover") recoil(from, t);
    if (name === "recover" && from === 13) {
      // The face rises by about 27px while she pushes off one knee.
      const chin = 154 - 24*t;
      for (let j = 12; j < (chin+16)/2; ++j) for (let i = 28; i < 84; ++i) {
        const k = (j*grid+i)*5;
        const w = Math.min(1, (chin + 16 - 2*j)/20, (i-28)/8, (84-i)/8);
        map[k] += w*(0.5*t - map[k]); map[k+1] += w*(54*t - map[k+1]);
        map[k+2] += w*(-0.5*(1-t) - map[k+2]); map[k+3] += w*(-54*(1-t) - map[k+3]);
      }
    }
    const [source, target = source] = name.split("/");
    if (name === "fall/recover") return;
    const a = arms[source]?.[from], b = arms[target]?.[to];
    if (!a || !b) return;
    for (let side = 0; side < Math.min(a.length, b.length); side++) {
      const sign = side ? 1 : -1;
      const catchFall = source === "recover" && from === 2;
      guideArm(a[side], b[side], t, catchFall ? sign*5 : 0,
        target === "idle" || catchFall ? 2 : -2, catchFall || (source === "recover" && from === 3));
    }
  }
  // Let the shoulders sag after contact and catch twice as she starts
  // crying. Keep both boots and the hem planted throughout the motion.
  function recoil(frame, t) {
    let dip = 0;
    if (frame === 3) dip = 2.5;
    if (frame === 5) dip = 1.5;
    if (frame === 6) dip = -1.15;
    if (frame === 7) dip = -1.6;
    if (!dip) return;
    const dy = 2*dip*Math.sin(Math.PI*t)**2;
    for (let j = 16; j < 85; j++) {
      const shift = dy*Math.min(1,(85-j)/21);
      for (let i = 19; i < 89; i++) {
        const k = (j*grid+i)*5;
        map[k+1] -= shift;
        map[k+3] -= shift;
      }
    }
  }
  // The fist in drawing 9 is part of the original face silhouette. Use
  // drawing 8 as a stationary base instead, and only sample the cuff,
  // forearm and exposed lap from 9. The other hand stays on the knee.
  const exposedLap = new Path2D("M91 158 Q103 155 104 138 L104 132 Q116 136 126 132 L128 143 L119 165 L120 185 Q105 184 96 191 L89 181Z");
  const cuff = new Path2D("M91 128 C93 118 101 117 106 122 C109 125 104 129 103 132 C107 145 96 160 88 155 C76 151 78 134 91 128Z");
  const upperSleeve = new Path2D("M126 150 C126 140 134 138 137 146 Q140 155 137 164 Q132 166 123 162Z");
  function drawPose(ctx, clip, frame) {
    const [x,y,w,h,anchor] = clip.frames[frame], s = clip.scale;
    ctx.drawImage(clip.texture, x,y,w,h, 110-anchor*s,214-h*s,w*s,h*s);
  }
  function smooth(t) {
    t = Math.max(0, Math.min(1,t));
    return t*t*(3-2*t);
  }
  // Slide the upper lash over the original iris. The lower lid rises a
  // little to meet it, leaving the glasses and the face in place.
  const lidSkin = new Path2D("M-12 0 C-10 -8 0 -12 6 -6 C11 -3 9 5 4 7 C-2 11 -9 13 -10 5Z");
  function closeEyes(ctx, amount) {
    if (!amount) return;
    const open = 1-amount;
    for (const right of [false,true]) {
      ctx.save();
      ctx.translate(right ? 129 : 102, right ? 110 : 114);
      if (right) ctx.scale(-1,1);
      const outerX = -8-1.5*open, outerY = -.8+(right ? .2 : 2)*open;
      const innerX = 6, innerY = .3-(right ? 3 : 4)*open;
      const x1 = -4-4*open, x2 = 1+open;
      const y1 = 1.6-9*open, y2 = 2-12*open;
      ctx.beginPath();
      ctx.rect(-14,-14,28,28);
      ctx.moveTo(outerX,outerY);
      ctx.bezierCurveTo(x1,y1,x2,y2,innerX,innerY);
      ctx.bezierCurveTo(x2,2+5*open,x1,1.6+5*open,outerX,outerY);
      ctx.closePath();
      ctx.save();
      ctx.clip("evenodd");
      const skin = ctx.createLinearGradient(0,-9,0,10);
      skin.addColorStop(0,"#f8d8c5");
      skin.addColorStop(.55,"#ffe1ce");
      skin.addColorStop(1,"#f8bead");
      ctx.globalAlpha = smooth(amount/.12);
      ctx.fillStyle = skin;
      ctx.fill(lidSkin);
      ctx.strokeStyle = "#745150a6";
      ctx.lineWidth = .72;
      ctx.beginPath();
      ctx.ellipse(.5,.3,10,8,0,-.25,3.5);
      ctx.stroke();
      ctx.restore();
      ctx.globalAlpha = smooth(amount/.14);
      ctx.fillStyle = "#492c30";
      ctx.beginPath();
      ctx.moveTo(outerX,outerY);
      ctx.bezierCurveTo(x1,y1,x2,y2,innerX,innerY);
      ctx.quadraticCurveTo(8,.2-3*open,6,innerY+1.65-.6*open);
      ctx.bezierCurveTo(x2,y2+3,x1,y1+2.6,outerX+1.5*open,outerY+1.5*open);
      ctx.lineTo(outerX-1.4*open,outerY+.2*open);
      ctx.fill();
      ctx.restore();
    }
  }
  function revealLap(ctx, clip, amount) {
    ctx.save();
    ctx.clip(exposedLap);
    ctx.globalAlpha = amount;
    ctx.translate(1.5,0);
    drawPose(ctx,clip,9);
    ctx.restore();
  }
  // Open the dry eyes from the next seated pose, aligned at the bridge
  // of the glasses. Their tears are gone before the hand reaches the lap.
  const lensesAfterWipe = new Path2D("M92 114 Q96 104 103 104 L116 108 Q129 94 138 108 L136 120 Q131 122 118 118 L114 118 Q105 125 97 125Z");
  function dryEyes(ctx, clip) {
    ctx.save();
    ctx.clip(lensesAfterWipe);
    ctx.translate(0,-11);
    drawPose(ctx,clip,11);
    ctx.restore();
  }
  // Keep the original tear drops in front of the lids until the sleeve
  // passes over each cheek. The cut happens behind the moving fabric.
  const rightTear = new Path2D("M130 113 Q134 111 136 114 Q137 117 135 118 Q135 116 132 115Z");
  const bothTears = new Path2D(rightTear);
  bothTears.addPath(new Path2D("M96 119 Q98 115 101 117 Q103 119 99 121 L99 124 Q97 123 96 119Z"));
  function seatedBody(ctx, clip, lean, lids, raised, frame, t) {
    // The moving hand never supplies motion vectors for the face. Use
    // only the two unobstructed drawings for the lean after it passes.
    if (lean > 0) {
      draw(ctx,clip,"lower",8,11,lean,0);
      return;
    }
    drawPose(ctx,clip,8);
    if (frame === 10) dryEyes(ctx,clip);
    closeEyes(ctx,lids);
    if (lids && (frame === 8 || (frame === 9 && t < .45))) {
      ctx.save();
      ctx.clip(frame === 8 ? bothTears : rightTear);
      drawPose(ctx,clip,8);
      ctx.restore();
    }
    revealLap(ctx,clip,raised);
  }
  function movingArm(ctx, clip, x, y, ex, ey, opacity) {
    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.save();
    ctx.translate(100,144);
    ctx.rotate(Math.atan2(100-ex,ey-144));
    ctx.scale(-1,Math.max(.8,Math.hypot(ex-100,ey-144)/17));
    ctx.translate(-132,-146);
    ctx.clip(upperSleeve);
    drawPose(ctx,clip,8);
    ctx.restore();

    // Work along the axis from knuckles to elbow in pose 9. Only the
    // knitted middle unfolds as the arm straightens across the glasses.
    ctx.translate(x,y);
    ctx.rotate(Math.atan2(ey-y,ex-x));
    const length = Math.hypot(ex-x,ey-y);
    function section(from, to, offset, stretch) {
      ctx.save();
      ctx.translate(offset,0);
      ctx.scale(stretch,1);
      ctx.translate(-from,0);
      ctx.beginPath();
      ctx.rect(from,-18,to-from,36);
      ctx.clip();
      ctx.rotate(-Math.atan2(21,-10));
      ctx.translate(-100,-124);
      ctx.clip(cuff);
      drawPose(ctx,clip,9);
      ctx.restore();
    }
    section(9,20,9,(length-12)/11);
    section(-12,9.5,-12,1);
    section(19.5,38,length-3.5,1);
    ctx.restore();
  }
  function wipe(ctx, clip, frame, t) {
    const lean = frame === 10 ? smooth((t-.46)/.54) : 0;
    const lids = frame === 8 ? smooth((t-.25)/.58) : frame === 9 ? 1 : 1-smooth((t-.08)/.38);
    const raised = frame === 8 ? smooth(t*7) : 1;
    seatedBody(ctx,clip,lean,lids,raised,frame,t);
    // Lift to the left cheek. Keep the cuff just under the eyes as it
    // travels right and back, then ease the elbow down.
    const u = smooth(t), arc = 4*u*(1-u);
    if (frame === 8) {
      movingArm(ctx,clip,113-5*arc,180-63*u,
        95-12*u-4*arc,160-33*u+4*arc,smooth(t*10));
    } else if (frame === 9) {
      const across = Math.sin(Math.PI*t) ** 2;
      // Trace a shallow arc on the return instead of retracing each drawing.
      const dip = 1.5 * across * Math.sin(2*Math.PI*t);
      movingArm(ctx,clip,113+29*across+u,117-5*across-dip,
        83+21*across-2*u,127-6*across+dip+u,1);
    } else {
      movingArm(ctx,clip,114-9*u-5*arc,117+70*u,
        81+16*u,128+33*u,1-smooth((t-.83)/.17));
    }
  }
  // At impact the open hands travel farther than a sleeve width. Keep
  // the forearm silhouette intact as the palm pivots around the elbow.
  const sleeves = {
    2: [new Path2D("M69 142 Q69 132 86 137 Q100 126 101 138 Q100 151 86 151 L70 146Z"),
        new Path2D("M146 136 Q147 130 161 134 Q177 120 175 139 L165 149 Q147 155 146 136Z")],
    3: [new Path2D("M86 167 Q75 175 79 188 Q61 189 67 198 Q75 203 85 196 Q97 183 98 175 Q98 161 86 167Z"),
        new Path2D("M134 171 Q139 156 147 165 Q156 170 154 180 Q169 173 167 189 Q158 195 150 190 Q143 186 134 171Z")],
    4: [new Path2D("M90 168 Q86 180 99 185 Q112 190 111 180 L107 165 Q95 153 90 168Z"),
        new Path2D("M140 167 Q144 175 140 182 Q139 186 130 185 Q119 191 120 179 L122 166 Q132 155 140 167Z")]
  };
  function brace(ctx, clip, from, t) {
    // The two drawings share palm centres. Give the leading hand a
    // slightly wider arc as she braces against the floor.
    for (let side = 0; side < 2; side++) {
      const a = arms.recover[from][side], b = arms.recover[from+1][side];
      const arc = 4*t*(1-t);
      const x = a[2] + t*(b[2]-a[2]) + (from === 2 ? (side ? 5 : -5) : 0)*arc;
      const y = a[3] + t*(b[3]-a[3]) + (from === 2 ? 2 : -4)*arc;
      const ex = a[0] + t*(b[0]-a[0]), ey = a[1] + t*(b[1]-a[1]);
      const angle = Math.atan2(ey-y, ex-x);
      const opacity = t*t / (t*t + (1-t)*(1-t));
      for (let n = 0; n < 2; n++) {
        const pose = n ? b : a;
        const [sx,sy,sw,sh,anchor] = clip.frames[from+n], s = clip.scale;
        ctx.save();
        ctx.translate(x,y);
        ctx.rotate(angle - Math.atan2(pose[1]-pose[3], pose[0]-pose[2]));
        ctx.translate(-pose[2],-pose[3]);
        ctx.clip(sleeves[from+n][side]);
        ctx.globalAlpha = n ? opacity : 1 - opacity*opacity;
        ctx.drawImage(clip.texture,sx,sy,sw,sh,110-anchor*s,214-sh*s,sw*s,sh*s);
        ctx.restore();
      }
    }
  }
  // Keep the RGBA sampler separate from the signed motion grid so the
  // hot loop uses one typed array format and fixed pixel/row strides.
  function sample(pixels, p, x, y) {
    const a = pixels[p] + x * (pixels[p+4] - pixels[p]);
    const b = pixels[p+stride] + x * (pixels[p+stride+4] - pixels[p+stride]);
    return a + (b-a)*y;
  }
  const scan = new Float32Array(grid * 5);
  function render(a, b, left, right, top) {
    const dest = out.data;
    dest.fill(0);
    for (let y = top; y < 438; y++) {
      const gy = Math.max(0, (y-1.5)*.25);
      const start = (gy|0)*grid*5, fy = gy-(gy|0);
      for (let i=0; i<scan.length; i++)
        scan[i] = map[start+i]*(1-fy) + map[start+i+grid*5]*fy;
      for (let x = left; x < right; x++) {
        const gx = (x-1.5)*.25, q = (gx|0)*5, fx = gx-(gx|0), r = 1-fx;
        const ax = x + scan[q]*r + scan[q+5]*fx, ay = y + scan[q+1]*r + scan[q+6]*fx;
        const bx = x + scan[q+2]*r + scan[q+7]*fx, by = y + scan[q+3]*r + scan[q+8]*fx;
        if (ax<0 || ay<0 || bx<0 || by<0 || ax>=439 || ay>=439 || bx>=439 || by>=439) continue;
        const pa = (ax|0)*4 + (ay|0)*stride, pb = (bx|0)*4 + (by|0)*stride;
        const i = x*4 + y*stride;
        const tx = ax-(ax|0), ty = ay-(ay|0), ux = bx-(bx|0), uy = by-(by|0);
        const aa = sample(a, pa+3, tx, ty), ab = sample(b, pb+3, ux, uy);
        if (aa + ab < 1) continue;
        let w = scan[q+4]*r + scan[q+9]*fx;
        if (Math.abs(aa-ab) > 100) w = w < .5 ? 2*w*w : 1-2*(1-w)*(1-w);
        const alpha = aa*(1-w) + ab*w;
        if (alpha < 1) continue;
        dest[i+3] = alpha;
        const red = sample(a, pa, tx, ty), green = sample(a, pa+1, tx, ty), blue = sample(a, pa+2, tx, ty);
        dest[i] = (red + (sample(b, pb, ux, uy)-red)*w)*255/alpha;
        dest[i+1] = (green + (sample(b, pb+1, ux, uy)-green)*w)*255/alpha;
        dest[i+2] = (blue + (sample(b, pb+2, ux, uy)-blue)*w)*255/alpha;
      }
    }
  }
  function framesFor(name) {
    if (cachedClip !== name) {
      cachedClip = name;
      loopCache.clear();
    }
    return loopCache;
  }
  function draw(ctx, clip, name, from, to, t, lift, target = clip, mirror = false) {
    const reuse = target === clip && !["legs", "blink", "headpat", "pinch", "affection", "fall", "land",
      "recover", "lower", "result", "sit-result"].includes(name);
    const frames = reuse && framesFor(name);
    const key = reuse && from + ":" + to + ":" + t;
    const hit = frames && frames.get(key);
    if (hit) {
      if (!mirror) {
        ctx.putImageData(hit.pixels, hit.x, hit.y);
        return;
      }
      paint.putImageData(hit.pixels, hit.x, hit.y);
      ctx.drawImage(surface, hit.x, hit.y, hit.pixels.width, hit.pixels.height,
        hit.x/2, hit.y/2, hit.pixels.width/2, hit.pixels.height/2);
      return;
    }
    let offset = pairs[name]?.[from+"-"+to];
    if (offset === undefined) {
      offset = pairs[name]?.[to+"-"+from];
      if (offset === undefined) throw new Error("Missing motion pair " + name + " " + from + "/" + to);
      [from, to] = [to, from];
      t = 1-t;
    }
    const a = pixels(clip,name,from), b = pixels(target,name,to);
    const f = clip.frames[from], g = target.frames[to], s = clip.scale*2, r = target.scale*2;
    const x = Math.max(2, Math.floor(210 - Math.max(f[4]*s,g[4]*r)));
    const right = Math.min(438, Math.ceil(230 + Math.max((f[2]-f[4])*s,(g[2]-g[4])*r)));
    const y = name === "legs" ? 332 : Math.max(0, Math.floor(418 - Math.max(f[3]*s,g[3]*r)));
    project(offset, t, name, from, to, y);
    if (name === "lower") {
      // Reveal the resting fingers only when the moving wrist is back.
      for (let j = 84; j < 100; j++) for (let i = 44; i < 61; i++) {
        const k = (j*grid+i)*5+4;
        const cover = smooth((16-Math.hypot(2*i-105,2*j-186))/7);
        map[k] *= 1 - cover*(1-smooth((t-.77)/.23));
      }
    }
    guideHands(name, from, to, t);
    render(a, b, x, right, y);
    // The destination has already been cleared. Write the dirty rectangle
    // once, using the intermediate canvas only for transformed artwork.
    const transformed = mirror || lift;
    const dest = transformed ? paint : ctx;
    dest.putImageData(out, 0, 0, x, y, right-x, 438-y);
    if (frames && frames.size < 120)
      frames.set(key, {x, y, pixels: dest.getImageData(x, y, right-x, 438-y)});
    if (transformed) ctx.drawImage(surface, x, y, right-x, 438-y, x/2, y/2-lift, (right-x)/2, (438-y)/2);
    if (name === "recover" && (from === 2 || from === 3)) brace(ctx, clip, from, t);
  }
  // Use one flow field for each corner of the current gaze triangle.
  // At a boundary the same two drawings and fields continue on both
  // sides, so a diagonal turn never switches abruptly to another face.
  const headMap = new Float32Array(grid * grid * 2);
  const headScan = new Float32Array(grid * 2);
  const headSum = new Float32Array(size * size * 4);
  const faceCache = new Map();
  const headTop = 74, headBottom = 270, headLeft = 90, headRight = 350;
  function addFace(source, faces) {
    const links = [];
    for (const target of faces) {
      if (target === source) continue;
      const lo = Math.min(source.id, target.id), hi = Math.max(source.id, target.id);
      const offset = pairs.gaze[lo + "-" + hi];
      if (offset === undefined) throw new Error("Missing gaze motion");
      links.push({ start: offset + (lo === source.id ? 0 : 2), weight: target.weight * .5 });
    }
    for (let j = 17; j <= 69; j++) for (let i = 21; i <= 89; i++) {
      let dx = 0, dy = 0;
      for (let pass = 0; pass < 2; pass++) {
        const x = Math.max(0, Math.min(grid - 1.001, i - dx * .25));
        const y = Math.max(0, Math.min(grid - 1.001, j - dy * .25));
        const q = (x|0) * 4 + (y|0) * row, fx = x - (x|0), fy = y - (y|0);
        dx = dy = 0;
        for (let n = 0; n < links.length; n++) {
          const link = links[n], p = link.start + q;
          dx += link.weight * bilinear(data, p, 4, row, fx, fy);
          dy += link.weight * bilinear(data, p + 1, 4, row, fx, fy);
        }
      }
      const k = (j * grid + i) * 2;
      headMap[k] = dx;
      headMap[k+1] = dy;
    }
    const rgba = pixels(source.clip, "head", source.face, faceCache, source.id);
    const opacity = source.opacity;
    for (let y = headTop; y < headBottom; y++) {
      const gy = (y - 1.5) * .25, k = (gy|0) * grid * 2, fy = gy - (gy|0);
      for (let i = 42; i < 180; i++)
        headScan[i] = headMap[k+i] * (1-fy) + headMap[k+i+grid*2] * fy;
      for (let x = headLeft; x < headRight; x++) {
        const gx = (x - 1.5) * .25, i = (gx|0)*2, fx = gx - (gx|0);
        const u = x - headScan[i]*(1-fx) - headScan[i+2]*fx;
        const v = y - headScan[i+1]*(1-fx) - headScan[i+3]*fx;
        const p = (u|0)*4 + (v|0)*stride, dest = x*4 + y*stride;
        const tx = u - (u|0), ty = v - (v|0);
        // Sample alpha first. Transparent texels need no colour work.
        for (let c = 3; c >= 0; --c) {
          const q = p+c;
          const a = rgba[q] + tx * (rgba[q+4] - rgba[q]);
          const b = rgba[q+stride] + tx * (rgba[q+stride+4] - rgba[q+stride]);
          const value = a + (b-a)*ty;
          if (c === 3 && value < 1) break;
          headSum[dest+c] += value * opacity;
        }
      }
    }
  }
  function head(ctx, faces) {
    headSum.fill(0, headTop*stride, headBottom*stride);
    const sum = faces.reduce((s, f) => s + f.weight*f.weight, 0);
    for (const face of faces) {
      face.opacity = face.weight * face.weight / sum;
      addFace(face, faces);
    }
    const dest = out.data;
    for (let y = headTop; y < headBottom; y++) {
      for (let i = y*stride + headLeft*4; i < y*stride + headRight*4; i += 4) {
        const alpha = headSum[i+3];
        dest[i+3] = alpha;
        if (alpha < .5) continue;
        const scale = 255 / alpha;
        dest[i] = headSum[i] * scale;
        dest[i+1] = headSum[i+1] * scale;
        dest[i+2] = headSum[i+2] * scale;
      }
    }
    const w = headRight - headLeft, h = headBottom - headTop;
    ctx.putImageData(out, 0, 0, headLeft, headTop, w, h);
  }
  return { load, draw, head, wipe, framesFor };
})();
