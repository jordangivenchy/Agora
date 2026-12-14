/* The website's files name each other through its `@/` alias. Metro
   follows that for any site file the app imports (metro.config.js); the
   type checker has to be told, alias by alias. tsconfig.json maps the
   one that carries code (`@/lib/stageQuality`). This one carries only
   types: src/lib/newsTies.ts on the site (what ties a news story to its
   questions and rooms, which the News tab imports as it is) takes the
   shape of a drafted question from `@/lib/motions`, a file the app can't
   load: it hashes with node:crypto. The shapes are the same ones the
   app's mirror of that file declares (src/motions.ts), so they are
   pointed there and not written out a third time.

   No import or export at the top of this file, on purpose: that is what
   makes the block below a module of its own and not an addition to one
   the checker would then have to find. */
declare module "@/lib/motions" {
  export type MotionShape = import("./motions").MotionShape;
  export type DraftedMotion = import("./motions").DraftedMotion;
}
