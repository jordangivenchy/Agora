"use client";

/* The roundtable: a second room format, for a small panel. Two to eight
   people sit round a table and the picture cuts to whoever is talking;
   the people listening are in a lit gallery that runs all the way round
   them, as many figures as there are listeners.

   A PROTOTYPE, behind lib/features ROUNDTABLE. The amphitheater stays
   the room; docs/roundtable.md has what is undecided.

   What keeps it honest is in two other files. Which shot is on screen
   is tableCam's rules, fed by who is really making sound: nobody picks.
   Where everyone sits and where the camera stands is tableLayout. This
   file draws: the same figures, sky and night as the amphitheater
   (AgoraScene3D), in its named-builder style, so each builder is a
   future .glb swap point.

   Cuts are cuts: the camera does not fly between shots (a fly-through
   of a table reads as a game, and it would cross people). Within a shot
   it drifts in a hair, so a held picture is not a still. */

import { useEffect, useLayoutEffect, useRef } from "react";
import * as THREE from "three";
import { AVATAR_COLORS, buildSky, figureGeometry, figureMaterial } from "./AgoraScene3D";
import { SKY, STAGE_LIGHT, STONE } from "./sceneTokens";
import { TableDirector, sameShot, type Shot } from "./tableCam";
import { GALLERY, TABLE, closeShot, galleryRoom, gallerySeats, tableSeats, wideShot, type CameraShot, type TableSeat } from "./tableLayout";
import { softwareWebGL } from "@/lib/stageQuality";

export interface TablePerson {
  id: string;
  name: string;
  side?: "pro" | "con" | null;
}

interface Props {
  /** The people at the table, left to right (tableLayout's seatPeople). */
  people: TablePerson[];
  /** Who is making sound at this instant. Asked every frame. */
  talking: () => Iterable<string>;
  /** Everyone listening: the gallery seats this many. */
  viewerCount: number;
  /** The recorder's browser, a weak machine: no antialiasing, one pixel a pixel. */
  performanceMode?: boolean;
  /** Hears each cut. */
  onShot?: (shot: Shot) => void;
  /** The shot to show, in place of the scene's own direction: for a
      finished discussion, whose cuts are worked out from its turns
      (tableCam's `shotsFor`), and for a held picture. */
  shot?: Shot | null;
}

const SIDE_COLOR = { pro: 0x8b5cf6, con: 0x4a9eff } as const;
const WOOD = 0x4a3524;
const BRONZE = 0x9a7440;

function hashOf(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/* ── Scene builders ── */

/** The floor the table stands on: the amphitheater's marble, a disc of
    it, and dark ground out to the gallery. */
function buildTableFloor(scene: THREE.Scene) {
  const marble = new THREE.Mesh(
    new THREE.CylinderGeometry(4.4, 4.4, 0.12, 48),
    new THREE.MeshStandardMaterial({ color: 0x9d927f, roughness: 0.7, metalness: 0.02 })
  );
  marble.position.y = -0.06;
  scene.add(marble);
  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(4.4, 0.06, 6, 64),
    new THREE.MeshStandardMaterial({ color: STONE.sideColor, roughness: 0.8 })
  );
  rim.rotation.x = Math.PI / 2;
  scene.add(rim);
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(60, 48),
    new THREE.MeshStandardMaterial({ color: 0x10131a, roughness: 1 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.1;
  scene.add(ground);
}

/** The table: a round top on one foot, a bronze band round its edge,
    and the light over it, which is returned. */
function buildTable(scene: THREE.Scene): THREE.PointLight {
  const wood = new THREE.MeshStandardMaterial({ color: WOOD, roughness: 0.55, metalness: 0.05 });
  const top = new THREE.Mesh(new THREE.CylinderGeometry(TABLE.radius, TABLE.radius, TABLE.thick, 48), wood);
  top.position.y = TABLE.topY - TABLE.thick / 2;
  scene.add(top);
  const band = new THREE.Mesh(
    new THREE.TorusGeometry(TABLE.radius, 0.035, 6, 64),
    new THREE.MeshStandardMaterial({ color: BRONZE, roughness: 0.4, metalness: 0.7 })
  );
  band.rotation.x = Math.PI / 2;
  band.position.y = TABLE.topY - TABLE.thick / 2;
  scene.add(band);
  const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.5, TABLE.topY - TABLE.thick, 16), wood);
  foot.position.y = (TABLE.topY - TABLE.thick) / 2;
  scene.add(foot);

  /* Nothing hangs over the table but light: a warm pool, the
     amphitheater's stage light. (A shade there stood in front of the
     gallery in the wide shot.) */
  const lamp = new THREE.PointLight(STAGE_LIGHT.color, STAGE_LIGHT.intensity, 16, STAGE_LIGHT.decay);
  lamp.position.y = 3.9;
  scene.add(lamp);
  return lamp;
}

/** The people at the table: a stool and a figure each, in their side's
    colour, and their name on a small plate over their head. Returns how
    to light whoever is talking. */
function buildTableSeats(scene: THREE.Scene, seats: TableSeat[], people: TablePerson[], time: { value: number }) {
  const group = new THREE.Group();
  scene.add(group);
  const n = Math.min(seats.length, people.length);
  const stool = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.42, 0.36, TABLE.seatY, 14),
    new THREE.MeshStandardMaterial({ color: 0x2a2233, roughness: 0.8 }),
    Math.max(1, n)
  );
  const figure = figureGeometry();
  const bodies = new THREE.InstancedMesh(figure.body, figureMaterial(time, false), Math.max(1, n));
  const heads = new THREE.InstancedMesh(figure.head, figureMaterial(time, true), Math.max(1, n));
  stool.count = bodies.count = heads.count = n;
  const dummy = new THREE.Object3D();
  const base: THREE.Color[] = [];
  const plates: THREE.Sprite[] = [];
  for (let i = 0; i < n; i++) {
    const seat = seats[i];
    const person = people[i];
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.position.set(seat.x, TABLE.seatY / 2, seat.z);
    dummy.updateMatrix();
    stool.setMatrixAt(i, dummy.matrix);
    dummy.rotation.set(0, seat.yaw, 0);
    dummy.position.set(seat.x, TABLE.seatY, seat.z);
    dummy.updateMatrix();
    bodies.setMatrixAt(i, dummy.matrix);
    heads.setMatrixAt(i, dummy.matrix);
    const color = new THREE.Color(person.side ? SIDE_COLOR[person.side] : AVATAR_COLORS[hashOf(person.id) % AVATAR_COLORS.length]);
    base.push(color);
    bodies.setColorAt(i, color);
    heads.setColorAt(i, color);
    const plate = namePlate(person.name);
    plate.position.set(seat.x, TABLE.seatY + 1.62, seat.z);
    group.add(plate);
    plates.push(plate);
  }
  group.add(stool, bodies, heads);

  /** Whoever is talking is brighter than the people listening to them. */
  const lit = new THREE.Color();
  const light = (talking: ReadonlySet<string>) => {
    for (let i = 0; i < n; i++) {
      lit.copy(base[i]).multiplyScalar(talking.has(people[i].id) ? 1.9 : 1);
      bodies.setColorAt(i, lit);
      heads.setColorAt(i, lit);
    }
    if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;
    if (heads.instanceColor) heads.instanceColor.needsUpdate = true;
  };
  /** A name is 3.4% of the picture's height, whatever the lens. */
  const sizePlates = (fov: number) => {
    const k = 0.034 * 2 * Math.tan((fov * Math.PI) / 360);
    for (const p of plates) p.scale.set(k * (512 / 112), k, 1);
  };
  const dispose = () => {
    scene.remove(group);
    for (const p of plates) {
      p.material.map?.dispose();
      p.material.dispose();
    }
    for (const m of [stool, bodies, heads]) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  };
  return { light, sizePlates, dispose };
}

/** A name over a head: drawn once, as text never as markup. */
function namePlate(name: string): THREE.Sprite {
  const cnv = document.createElement("canvas");
  cnv.width = 512;
  cnv.height = 112;
  const ctx = cnv.getContext("2d");
  if (ctx) {
    const text = name.length > 18 ? `${name.slice(0, 17)}…` : name;
    ctx.font = "600 52px 'DM Sans', system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const w = Math.min(500, ctx.measureText(text).width + 56);
    ctx.fillStyle = "#000";
    ctx.beginPath();
    ctx.roundRect((512 - w) / 2, 12, w, 88, 44);
    ctx.fill();
    ctx.fillStyle = "#f5f5f0";
    ctx.fillText(text, 256, 58);
  }
  const map = new THREE.CanvasTexture(cnv);
  map.colorSpace = THREE.SRGBColorSpace;
  /* The same size on screen near or far (`sizePlates` sets it for the lens). */
  return new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, fog: false, toneMapped: false, sizeAttenuation: false }));
}

/** The gallery: steps all the way round, a seat and a figure for each
    of the first `count` listeners (tableLayout's order), and lanterns
    along its top. The room's real number, never a painted crowd. */
function buildGallery(scene: THREE.Scene, count: number, time: { value: number }) {
  const group = new THREE.Group();
  scene.add(group);
  const stone = new THREE.MeshStandardMaterial({ color: 0x2c2a33, roughness: 0.9 });
  for (let row = 0; row < GALLERY.rows; row++) {
    const r0 = GALLERY.inner + row * GALLERY.rowStep - GALLERY.rowStep / 2;
    const top = GALLERY.floorY - 0.3 + row * GALLERY.rise;
    const tread = new THREE.Mesh(new THREE.RingGeometry(r0, r0 + GALLERY.rowStep, 64), stone);
    tread.rotation.x = -Math.PI / 2;
    tread.position.y = top;
    const riser = new THREE.Mesh(new THREE.CylinderGeometry(r0, r0, GALLERY.rise, 64, 1, true), new THREE.MeshStandardMaterial({ color: 0x22202a, roughness: 0.95, side: THREE.BackSide }));
    riser.position.y = top - GALLERY.rise / 2;
    group.add(tread, riser);
  }

  const all = gallerySeats();
  const seated = all.slice(0, Math.max(0, Math.min(all.length, Math.floor(count))));
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const cushions = new THREE.InstancedMesh(new THREE.BoxGeometry(1.0, 0.3, 0.8), new THREE.MeshStandardMaterial({ flatShading: true }), all.length);
  all.forEach((s, i) => {
    dummy.rotation.set(0, s.yaw, 0);
    dummy.scale.set(1, 1, 1);
    dummy.position.set(s.x, s.y - 0.15, s.z);
    dummy.updateMatrix();
    cushions.setMatrixAt(i, dummy.matrix);
    cushions.setColorAt(i, color.setHex(i < seated.length ? 0x4b3d86 : 0x17152a));
  });
  group.add(cushions);
  const figure = figureGeometry();
  const bodies = new THREE.InstancedMesh(figure.body, figureMaterial(time, false), Math.max(1, seated.length));
  const heads = new THREE.InstancedMesh(figure.head, figureMaterial(time, true), Math.max(1, seated.length));
  bodies.count = heads.count = seated.length;
  seated.forEach((s, i) => {
    dummy.rotation.set(0, s.yaw, 0);
    dummy.position.set(s.x, s.y, s.z);
    dummy.updateMatrix();
    bodies.setMatrixAt(i, dummy.matrix);
    heads.setMatrixAt(i, dummy.matrix);
    color.setHex(AVATAR_COLORS[i % AVATAR_COLORS.length]);
    bodies.setColorAt(i, color);
    heads.setColorAt(i, color);
  });
  group.add(bodies, heads);

  /* Lights set into the gallery's foot, eight round the ring, with
     nothing standing up for them to stand in front of anybody: the
     audience is lit, so it is in every picture, not a dark wall. */
  const lanterns: THREE.PointLight[] = [];
  const glow = new THREE.MeshBasicMaterial({ color: 0xffc98a, fog: false });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const r = GALLERY.inner - GALLERY.rowStep / 2 - 0.12;
    const x = r * Math.sin(a);
    const z = -r * Math.cos(a);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), glow);
    lamp.position.set(x, 0.16, z);
    group.add(lamp);
    const light = new THREE.PointLight(0xffb570, 24, 16, 1.9);
    light.position.set(x * 0.86, 1.6, z * 0.86);
    group.add(light);
    lanterns.push(light);
  }
  const dispose = () => {
    scene.remove(group);
    group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      const mat = mesh.material;
      (Array.isArray(mat) ? mat : [mat]).forEach((m) => m.dispose());
    });
  };
  return { dispose, lanterns };
}

function place(camera: THREE.PerspectiveCamera, shot: CameraShot, look: THREE.Vector3) {
  camera.position.set(...shot.pos);
  look.set(...shot.look);
  camera.fov = shot.fov;
  camera.updateProjectionMatrix();
  camera.lookAt(look);
}

export default function TableScene3D({ people, talking, viewerCount, performanceMode = false, onShot, shot: given = null }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const talkingRef = useRef(talking);
  const onShotRef = useRef(onShot);
  const givenRef = useRef(given);
  useLayoutEffect(() => {
    talkingRef.current = talking;
    onShotRef.current = onShot;
    givenRef.current = given;
  }, [talking, onShot, given]);

  /* The people and the count as one key: the world is small enough to
     build again when either changes (someone sits down at the table, a
     listener arrives). The camera's shot is kept across a rebuild. */
  const seatedKey = people.map((p) => `${p.id}:${p.side ?? ""}:${p.name}`).join("|");
  const peopleRef = useRef(people);
  useLayoutEffect(() => {
    peopleRef.current = people;
  }, [people]);
  const gallery = Math.min(galleryRoom(), Math.max(0, Math.floor(viewerCount)));
  const director = useRef<TableDirector | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const weak = performanceMode || softwareWebGL();
    const dpr = weak ? 1 : Math.min(window.devicePixelRatio, 1.5);
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: !weak && dpr < 1.5, powerPreference: "high-performance" });
    } catch {
      return; // no WebGL: the page's flat stage is what there is
    }
    renderer.setPixelRatio(dpr);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.55;
    host.appendChild(renderer.domElement);
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(SKY.zenith);
    scene.fog = new THREE.FogExp2(SKY.horizon, 0.016);
    scene.add(new THREE.HemisphereLight(0x24344a, 0x0c130c, 0.85));
    const moon = new THREE.DirectionalLight(0x8ab4ff, 0.45);
    moon.position.set(-24, 38, -20);
    scene.add(moon);

    const time = { value: 0 };
    buildSky(scene);
    buildTableFloor(scene);
    const lamp = buildTable(scene);
    const seats = tableSeats(peopleRef.current.length);
    const table = buildTableSeats(scene, seats, peopleRef.current, time);
    const stand = buildGallery(scene, gallery, time);

    const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 400);
    const look = new THREE.Vector3();
    let aspect = 16 / 9;
    const shotOf = (shot: Shot): CameraShot => {
      if (shot.kind === "close") {
        const at = peopleRef.current.findIndex((p) => p.id === shot.id);
        if (at >= 0 && seats[at]) return closeShot(seats[at]);
      }
      return wideShot(aspect);
    };
    director.current ??= new TableDirector();
    let shot: Shot = givenRef.current ?? director.current.current();
    let cutAt = performance.now();
    const cutTo = (to: CameraShot) => {
      place(camera, to, look);
      table.sizePlates(to.fov);
    };
    const resize = () => {
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (w < 2 || h < 2) return;
      aspect = w / h;
      renderer.setSize(w, h, false);
      camera.aspect = aspect;
      cutTo(shotOf(shot));
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(host);

    let raf = 0;
    let last = performance.now();
    const lit = new Set<string>();
    const frame = () => {
      raf = requestAnimationFrame(frame);
      if (document.hidden) return;
      /* The page's clock, not the frame's own stamp: it is the clock the
         voices are timed by (TalkingNow), and the two can differ. */
      const now = performance.now();
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (!still) time.value += dt;

      lit.clear();
      for (const id of talkingRef.current()) lit.add(id);
      table.light(lit);
      /* The director hears everything either way, so handing the
         picture back to it mid-conversation is seamless. */
      const directed = director.current!.step(now, lit);
      const next = givenRef.current ?? directed;
      if (!sameShot(next, shot)) {
        shot = next;
        cutAt = now;
        cutTo(shotOf(shot));
        onShotRef.current?.(shot);
      } else if (!still) {
        /* Held: a slow drift in, three percent over the first eight seconds. */
        const base = shotOf(shot);
        const k = Math.min(1, (now - cutAt) / 8000) * 0.03;
        camera.position.set(base.pos[0] + (base.look[0] - base.pos[0]) * k, base.pos[1] + (base.look[1] - base.pos[1]) * k, base.pos[2] + (base.look[2] - base.pos[2]) * k);
        camera.lookAt(look);
      }
      /* The lamp over the table breathes a little, as the stage's does. */
      lamp.intensity = STAGE_LIGHT.intensity * (still ? 1 : 1 + 0.03 * Math.sin(now / 900));
      renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      table.dispose();
      stand.dispose();
      scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh && !(o as THREE.Points).isPoints) return;
        mesh.geometry?.dispose();
        const mat = mesh.material;
        (Array.isArray(mat) ? mat : [mat]).forEach((m) => m?.dispose());
      });
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [seatedKey, gallery, performanceMode]);

  return <div ref={hostRef} className="ag-table-scene" style={{ position: "absolute", inset: 0 }} aria-hidden="true" />;
}
