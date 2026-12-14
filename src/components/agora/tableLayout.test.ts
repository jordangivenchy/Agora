import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { GALLERY, TABLE, closeShot, galleryRoom, gallerySeats, seatPeople, tableFits, tableSeats, wideShot, type CameraShot } from "./tableLayout";

const cameraFor = (shot: CameraShot, aspect: number) => {
  const cam = new THREE.PerspectiveCamera(shot.fov, aspect, 0.1, 300);
  cam.position.set(...shot.pos);
  cam.lookAt(new THREE.Vector3(...shot.look));
  cam.updateMatrixWorld();
  return cam;
};
/** A seated figure's head, where the camera's picture has it (-1..1 both ways). */
const headIn = (cam: THREE.PerspectiveCamera, x: number, z: number, y = TABLE.seatY + 1.2) => new THREE.Vector3(x, y, z).project(cam);

describe("the table", () => {
  it("is for two to eight people", () => {
    expect([1, 2, 5, 8, 9].map(tableFits)).toEqual([false, true, true, true, false]);
    expect(tableSeats(12)).toHaveLength(8);
    expect(tableSeats(0)).toEqual([]);
  });

  it("seats everyone clear of their neighbours, facing the middle", () => {
    for (let n = 2; n <= 8; n++) {
      const seats = tableSeats(n);
      expect(seats).toHaveLength(n);
      for (let i = 1; i < n; i++) {
        expect(Math.hypot(seats[i].x - seats[i - 1].x, seats[i].z - seats[i - 1].z), `${n} people`).toBeGreaterThan(1.5);
      }
      for (const s of seats) {
        expect(Math.hypot(s.x, s.z)).toBeCloseTo(TABLE.seatRadius, 5);
        /* A figure faces +z before it is turned: turned by `yaw` it looks at the middle. */
        expect(Math.sin(s.yaw) * TABLE.seatRadius).toBeCloseTo(-s.x, 5);
        expect(Math.cos(s.yaw) * TABLE.seatRadius).toBeCloseTo(-s.z, 5);
      }
      /* Left to right, and the same either side of the middle. */
      for (let i = 0; i < n; i++) expect(seats[i].x).toBeCloseTo(-seats[n - 1 - i].x, 5);
    }
  });

  it("leaves the ring open toward the wide camera: nobody has their back to it", () => {
    for (let n = 2; n <= 8; n++) {
      for (const s of tableSeats(n)) expect(Math.abs(s.angle), `${n} people`).toBeLessThanOrEqual((146 * Math.PI) / 180 + 1e-9);
    }
    /* Two people face each other across it. */
    const [a, b] = tableSeats(2);
    expect(a.z).toBeCloseTo(0, 5);
    expect(a.x).toBeCloseTo(-b.x, 5);
  });

  it("gives the host the middle seat, the guests out to each side in turn", () => {
    const people = ["h", "a", "b", "c", "d"].map((id) => ({ id }));
    expect(seatPeople(people, "h").map((p) => p.id)).toEqual(["c", "a", "h", "b", "d"]);
    expect(seatPeople(people.slice(0, 4), "h").map((p) => p.id)).toEqual(["b", "h", "a", "c"]);
    expect(seatPeople(people.slice(0, 2), "h").map((p) => p.id)).toEqual(["h", "a"]);
    /* No host among them: as they came. */
    expect(seatPeople(people, null).map((p) => p.id)).toEqual(["h", "a", "b", "c", "d"]);
    /* Nine on stage: eight seats. */
    expect(seatPeople(Array.from({ length: 9 }, (_, i) => ({ id: `p${i}` })), "p0")).toHaveLength(8);
  });
});

describe("the gallery", () => {
  const seats = gallerySeats();

  it("runs all the way round, clear of the table, each row higher than the one in front", () => {
    expect(seats).toHaveLength(galleryRoom());
    expect(galleryRoom()).toBeGreaterThan(300);
    for (const s of seats) {
      expect(Math.hypot(s.x, s.z)).toBeGreaterThanOrEqual(GALLERY.inner - 1e-9);
      expect(s.y).toBeCloseTo(GALLERY.floorY + s.row * GALLERY.rise, 5);
    }
    const quadrants = new Set(seats.map((s) => `${Math.sign(Math.round(s.x))}:${Math.sign(Math.round(s.z))}`));
    expect(quadrants.size).toBeGreaterThanOrEqual(8);
  });

  it("no two seats share a place", () => {
    const byRow = new Map<number, typeof seats>();
    for (const s of seats) byRow.set(s.row, [...(byRow.get(s.row) ?? []), s]);
    for (const row of byRow.values()) {
      const sorted = [...row].sort((a, b) => a.angle - b.angle);
      for (let i = 1; i < sorted.length; i++) {
        expect(Math.hypot(sorted[i].x - sorted[i - 1].x, sorted[i].z - sorted[i - 1].z)).toBeGreaterThan(1.1);
      }
    }
  });

  it("fills as a stand: the middle first, then outward and upward together", () => {
    expect(seats[0].row).toBe(0);
    expect(seats[0].angle).toBe(0);
    expect(seats[0].z).toBeLessThan(0);
    /* The first twenty-five people are in the wide shot, on two rows. */
    const cam = cameraFor(wideShot(16 / 9), 16 / 9);
    for (const s of seats.slice(0, 25)) {
      const p = headIn(cam, s.x, s.z, s.y + 1.2);
      expect(Math.abs(p.x)).toBeLessThan(1);
      expect(Math.abs(p.y)).toBeLessThan(1);
    }
    expect(new Set(seats.slice(0, 25).map((s) => s.row))).toEqual(new Set([0, 1]));
    /* By forty there is someone behind every seat at the table: in the
       front row out to the sides. */
    const forty = seats.slice(0, 40);
    expect(forty.some((s) => s.row === 0 && s.angle > (60 * Math.PI) / 180)).toBe(true);
    expect(forty.some((s) => s.row === 0 && s.angle < (-60 * Math.PI) / 180)).toBe(true);
    /* And the last to fill are behind the wide camera. */
    expect(seats[seats.length - 1].z).toBeGreaterThan(0);
    expect(Math.abs(seats[seats.length - 1].angle)).toBeGreaterThan((150 * Math.PI) / 180);
  });
});

describe("the shots", () => {
  it("the wide shot has everyone at the table in it, at any shape of window", () => {
    for (const aspect of [16 / 9, 16 / 10, 4 / 3, 1, 9 / 16]) {
      const cam = cameraFor(wideShot(aspect), aspect);
      for (let n = 2; n <= 8; n++) {
        for (const s of tableSeats(n)) {
          const head = headIn(cam, s.x, s.z);
          expect(Math.abs(head.x), `${n} people at ${aspect.toFixed(2)}`).toBeLessThan(0.97);
          expect(Math.abs(head.y), `${n} people at ${aspect.toFixed(2)}`).toBeLessThan(0.97);
          expect(head.z).toBeLessThan(1);
        }
      }
    }
  });

  it("a close shot has its person in the middle of the picture, and large", () => {
    for (let n = 2; n <= 8; n++) {
      const seats = tableSeats(n);
      for (const s of seats) {
        const shot = closeShot(s);
        const cam = cameraFor(shot, 16 / 9);
        const head = headIn(cam, s.x, s.z);
        expect(Math.abs(head.x)).toBeLessThan(0.05);
        /* Their head in the upper part of the picture, their name over it still in. */
        expect(head.y).toBeGreaterThan(0.1);
        expect(head.y).toBeLessThan(0.5);
        expect(headIn(cam, s.x, s.z, TABLE.seatY + 1.62).y).toBeLessThan(0.9);
        /* A figure 1.4 tall takes more than half of the height. */
        const feet = headIn(cam, s.x, s.z, TABLE.seatY);
        expect(Math.abs(head.y - feet.y) / 2).toBeGreaterThan(0.4);
        /* The camera is inside the gallery, across the table from them. */
        expect(Math.hypot(shot.pos[0], shot.pos[2])).toBeLessThan(GALLERY.inner);
        expect(shot.pos[0] * s.x + shot.pos[2] * s.z).toBeLessThanOrEqual(0.5);
      }
    }
  });

  it("has nobody between the camera and the person", () => {
    for (let n = 2; n <= 8; n++) {
      const seats = tableSeats(n);
      for (const s of seats) {
        const shot = closeShot(s);
        const from = new THREE.Vector3(...shot.pos);
        const to = new THREE.Vector3(...shot.look);
        const ray = new THREE.Ray(from, to.clone().sub(from).normalize());
        for (const other of seats) {
          if (other === s) continue;
          /* Their head: a ball a third of a unit across. */
          const head = new THREE.Vector3(other.x, TABLE.seatY + 1.2, other.z);
          const along = head.clone().sub(from).dot(ray.direction);
          if (along <= 0 || along >= from.distanceTo(to)) continue;
          expect(ray.distanceToPoint(head), `${n} people`).toBeGreaterThan(0.3);
        }
      }
    }
  });
});
