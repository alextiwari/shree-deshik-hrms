'use client';
// Live 3D of a project drawn from its units: a tower (floors × units, wrapping round the building) or a layout of
// row houses / plots (from the boxes marked on the site plan). Drag to turn, pinch / wheel to zoom, tap a unit.
// Colours = live status. Uses three.js, loaded only when this view opens.
import { useEffect, useRef, useState } from 'react';

const COL: Record<string, number> = { available: 0x22b06b, hold: 0xf0a020, booked: 0xe0473c, sold: 0x7a1f1f, blocked: 0x6b7280 };
export type Unit3D = { id: number; label: string; status: string; floor?: number | null; block?: string | null; shape?: number[] | null; category?: string | null; config?: string | null };

export function Live3D({ units, plan, filter, onPick, height = 520 }: { units: Unit3D[]; plan?: any; filter?: string; onPick?: (u: Unit3D) => void; height?: number }) {
  const box = useRef<HTMLDivElement>(null); const [err, setErr] = useState(''); const [hover, setHover] = useState<Unit3D | null>(null);
  const pickRef = useRef(onPick); pickRef.current = onPick;
  useEffect(() => {
    let stop = false; let cleanup = () => {};
    (async () => {
      try {
        const THREE = await import('three'); const { OrbitControls } = await import('three/examples/jsm/controls/OrbitControls.js');
        if (stop || !box.current) return;
        const el = box.current; const w = el.clientWidth || 800, h = height;
        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); renderer.setSize(w, h); el.appendChild(renderer.domElement);
        const scene = new THREE.Scene(); scene.background = new THREE.Color(0xe9eef5); scene.fog = new THREE.Fog(0xe9eef5, 400, 1400);
        const cam = new THREE.PerspectiveCamera(40, w / h, 1, 4000);
        scene.add(new THREE.HemisphereLight(0xffffff, 0x8892a6, 1.1)); const sun = new THREE.DirectionalLight(0xffffff, 1.3); sun.position.set(300, 500, 250); scene.add(sun);
        const ground = new THREE.Mesh(new THREE.CircleGeometry(900, 64), new THREE.MeshLambertMaterial({ color: 0xc9d3c0 })); ground.rotation.x = -Math.PI / 2; scene.add(ground);
        const pickables: any[] = []; const edge = new THREE.LineBasicMaterial({ color: 0x1f2937, transparent: true, opacity: .35 });
        const add = (u: Unit3D, x: number, y: number, z: number, sx: number, sy: number, sz: number) => {
          const dim = !!filter && u.status !== filter; const c = dim ? 0xcfd5de : (COL[u.status] ?? 0x22b06b);
          const g = new THREE.BoxGeometry(sx, sy, sz); const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: c, transparent: dim, opacity: dim ? .45 : 1 }));
          m.position.set(x, y, z); (m as any).userData = { u }; scene.add(m); pickables.push(m);
          const e = new THREE.LineSegments(new THREE.EdgesGeometry(g), edge); e.position.copy(m.position); scene.add(e);
        };
        let size = 200;
        const towers = units.filter(u => u.floor != null && !Array.isArray(u.shape));
        if (towers.length) {
          // one block per wing; units of a floor go round the 4 sides of the block
          const blocks = [...new Set(towers.map(u => u.block || 'A'))].sort(); const fh = 12, uw = 18, depth = 16;
          blocks.forEach((bk, bi) => {
            const us = towers.filter(u => (u.block || 'A') === bk); const floors = [...new Set(us.map(u => u.floor ?? 0))].sort((a, b) => a - b);
            const per = Math.max(...floors.map(f => us.filter(u => (u.floor ?? 0) === f).length)); const side = Math.max(1, Math.ceil(per / 4)); const half = (side * uw) / 2 + depth / 2;
            const ox = (bi - (blocks.length - 1) / 2) * (half * 2 + 40);
            const core = new THREE.Mesh(new THREE.BoxGeometry(side * uw - 2, floors.length * fh, side * uw - 2), new THREE.MeshLambertMaterial({ color: 0x9aa3b2 }));
            core.position.set(ox, floors.length * fh / 2, 0); scene.add(core);
            floors.forEach((f, fi) => { const row = us.filter(u => (u.floor ?? 0) === f).sort((a, b) => String(a.label).localeCompare(String(b.label), undefined, { numeric: true }));
              row.forEach((u, i) => { const s = Math.floor(i / side), k = i % side; const off = -((side - 1) * uw) / 2 + k * uw; const y = fi * fh + fh / 2;
                if (s % 4 === 0) add(u, ox + off, y, half, uw - 1.5, fh - 1.5, depth); else if (s % 4 === 1) add(u, ox + half, y, -off, depth, fh - 1.5, uw - 1.5);
                else if (s % 4 === 2) add(u, ox - off, y, -half, uw - 1.5, fh - 1.5, depth); else add(u, ox - half, y, off, depth, fh - 1.5, uw - 1.5); }); });
            size = Math.max(size, floors.length * fh * 1.6, (half * 2 + 40) * blocks.length);
          });
        } else {
          // layout: boxes from the site plan (1000 × 1000·aspect), plots flat, houses tall
          const shaped = units.filter(u => Array.isArray(u.shape)); const aspect = Number(plan?.aspect) || .6; const W = 600, H = W * aspect; const sc = W / 1000;
          const ground2 = new THREE.Mesh(new THREE.PlaneGeometry(W + 40, H + 40), new THREE.MeshLambertMaterial({ color: 0xdfe5d6 })); ground2.rotation.x = -Math.PI / 2; ground2.position.y = .2; scene.add(ground2);
          shaped.forEach(u => { const [x0, y0, x1, y1] = u.shape as number[]; const sx = Math.max(2, (x1 - x0) * sc), sz = Math.max(2, (y1 - y0) * sc);
            const plot = /plot/i.test(u.category ?? '') || /plot/i.test(u.config ?? ''); const shop = /shop|shed|office/i.test(u.category ?? ''); const sy = plot ? 1.5 : shop ? Math.min(sx, sz) * .8 : Math.min(sx, sz) * 1.2;
            add(u, (x0 + x1) / 2 * sc - W / 2, sy / 2 + .3, (y0 + y1) / 2 * sc - H / 2, sx - .8, sy, sz - .8); });
          if (!shaped.length) throw new Error('This project has no floors or marked units yet – set it up in "Set up 3D".');
          size = Math.max(W, H);
        }
        cam.position.set(size * .9, size * .75, size * 1.05);
        const ctl = new OrbitControls(cam, renderer.domElement); ctl.enableDamping = true; ctl.maxPolarAngle = Math.PI / 2.05; ctl.minDistance = 40; ctl.maxDistance = size * 3; ctl.target.set(0, towers.length ? size * .25 : 0, 0); ctl.autoRotate = true; ctl.autoRotateSpeed = .6;
        renderer.domElement.addEventListener('pointerdown', () => { ctl.autoRotate = false; }, { once: true });
        const ray = new THREE.Raycaster(); const v = new THREE.Vector2(); let down = { x: 0, y: 0 };
        const at = (e: PointerEvent) => { const r = renderer.domElement.getBoundingClientRect(); v.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(v, cam); return ray.intersectObjects(pickables)[0]?.object as any; };
        const pd = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY }; };
        const pu = (e: PointerEvent) => { if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return; const o = at(e); if (o) pickRef.current?.(o.userData.u); };
        const pm = (e: PointerEvent) => { if (e.pointerType !== 'mouse') return; const o = at(e); setHover(o ? o.userData.u : null); renderer.domElement.style.cursor = o ? 'pointer' : 'grab'; };
        renderer.domElement.addEventListener('pointerdown', pd); renderer.domElement.addEventListener('pointerup', pu); renderer.domElement.addEventListener('pointermove', pm);
        const onResize = () => { const nw = el.clientWidth || w; renderer.setSize(nw, h); cam.aspect = nw / h; cam.updateProjectionMatrix(); }; window.addEventListener('resize', onResize);
        let raf = 0; const loop = () => { raf = requestAnimationFrame(loop); ctl.update(); renderer.render(scene, cam); }; loop();
        cleanup = () => { cancelAnimationFrame(raf); window.removeEventListener('resize', onResize); ctl.dispose(); renderer.dispose(); scene.traverse((o: any) => { o.geometry?.dispose?.(); o.material?.dispose?.(); }); el.innerHTML = ''; };
      } catch (e: any) { setErr(e?.message ?? 'Could not show 3D on this device'); }
    })();
    return () => { stop = true; cleanup(); };
  }, [units, plan, filter, height]);
  return <div className="l3d" style={{ height }}>
    <div ref={box} className="l3d-canvas" />
    {err && <div className="l3d-msg">{err}</div>}
    <div className="l3d-legend">{Object.entries({ available: 'Available', hold: 'On hold', booked: 'Booked', sold: 'Sold' }).map(([k, l]) => <span key={k}><i style={{ background: '#' + COL[k].toString(16).padStart(6, '0') }} />{l}</span>)}</div>
    {hover && <div className="l3d-tip">{hover.label}{hover.config ? ` · ${hover.config}` : ''} · {hover.status}</div>}
    <div className="l3d-help">☝️ Drag to turn · pinch / scroll to zoom · tap a unit</div>
  </div>;
}
