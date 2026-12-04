// The question mark reaches over, gently lifts the tissue, and turns back into a question mark.
// Visitors can also drag the tissue themselves.

import { GRIPPER, gripperShape, LAST_LINK, linkTransform, QUESTION_MARK, reach } from "./arm";
import { createRenderer, project, TILT, unproject, type Camera } from "./renderer";
import { createTissue, type Grip, type Point, type Point3 } from "./tissue";

/** Just under one 60 Hz frame, so every frame gets a step. */
const STEP_LENGTH = 16.6;
const LIFT_LENGTH = 10400;
const PAUSE_BEFORE_LIFT = 700;

type View = {
  /** The spot on the tissue that gets pinched. */
  pinch: Point;
  /** The size of that spot. */
  patch: number;
  /** How far to the right of the arm's base that spot sits, in ems. */
  reach: number;
  liftHeight: number;
  handAngle: number;
  posture: number[];
  /** Delay between one joint unfolding and the next, which keeps the arm off the headline. */
  stagger: number;
};

const BESIDE_HEADLINE: View = {
  pinch: [-0.58, -0.04],
  patch: 0.13,
  reach: 1.34,
  liftHeight: 0.32,
  handAngle: -72,
  posture: [88, 38, -12],
  stagger: 0,
};

const BELOW_HEADLINE: View = {
  pinch: [0.45, -0.6],
  patch: 0.13,
  reach: 0.84,
  liftHeight: 0.24,
  handAngle: -96,
  posture: [50, 0, -50],
  stagger: 80,
};

const clamp = (value: number, low = 0, high = 1) => Math.max(low, Math.min(high, value));

/** Eases from 0 to 1 between two moments. */
const ramp = (from: number, to: number, time: number) => {
  const t = clamp((time - from) / (to - from));
  return t * t * t * (10 - 15 * t + 6 * t * t);
};

type Drag = {
  grip: Grip;
  start: Point;
  rest: Point3;
  /** How far the tissue rises on contact. Touch needs it, because moving a finger up scrolls. */
  rise: number;
  goal: Point3;
  released: boolean;
};

/** Waits until the section is nearly on screen, then runs the scene. Returns a function that stops it. */
export function startScene(stage: HTMLElement, arm: SVGSVGElement) {
  let stop: (() => void) | undefined;
  const nearby = new IntersectionObserver(
    (entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      nearby.disconnect();
      stop = runScene(stage, arm);
    },
    { rootMargin: "600px 0px" },
  );
  nearby.observe(arm);

  return () => {
    nearby.disconnect();
    stop?.();
  };
}

function runScene(stage: HTMLElement, arm: SVGSVGElement) {
  const canvas = stage.querySelector("canvas");
  const content = stage.parentElement;
  const links = [...arm.querySelectorAll(".arm-link")];
  const gripper = arm.querySelector(".arm-gripper");
  if (!canvas || !content) return;

  const tissue = createTissue();
  let renderer = createRenderer(canvas, tissue);
  if (!renderer) {
    stage.hidden = true;
    return;
  }

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const stacked = window.matchMedia("(max-width: 860px)");
  const camera: Camera = { width: 1, height: 1, x: 0, y: 0, scale: 1, turn: 0 };

  // Where the arm's drawing starts and the size of 1em, in canvas pixels.
  let armX = 0;
  let armY = 0;
  let em = 1;
  let view = BESIDE_HEADLINE;

  let liftTime = LIFT_LENGTH;
  let liftGrip: Grip | null = null;
  let drag: Drag | null = null;

  let frameRequest = 0;
  let lastFrame = 0;
  let clock = 0;
  let unsimulated = 0;
  let restlessFrames = 0;
  let sway = 1;
  let onScreen = false;
  let readyToLift = true;

  // Safari ignores page zoom for text sized in vw, so the stylesheet uses this instead.
  const measurePage = () => {
    content.style.setProperty("--page-vw", `${document.documentElement.clientWidth / 100}px`);
  };

  const layOut = () => {
    const armBox = arm.getBoundingClientRect();
    const contentBox = content.getBoundingClientRect();
    em = armBox.width;
    view = stacked.matches ? BELOW_HEADLINE : BESIDE_HEADLINE;

    // Place the tissue so the spot to pinch is where the arm naturally reaches.
    // Below the headline, the stylesheet already sets its size and height on the page.
    const tipX = armBox.left + view.reach * em;
    stage.removeAttribute("style");
    if (!stacked.matches) {
      const { clientWidth, clientHeight } = document.documentElement;
      const usual = Math.min(2.35 * em, (0.96 * clientWidth - tipX) / 1.58);

      // On wide screens the tissue grows to the right, so the arm holds it nearer its left edge.
      const widest = (0.9 * clientWidth - tipX + 0.42 * usual) / 2.02;
      const grown = Math.max(usual, Math.min(widest, 0.35 * clientHeight));
      const growth = grown / usual;
      view = {
        ...BESIDE_HEADLINE,
        pinch: [0.42 / growth - 1, -0.04],
        patch: BESIDE_HEADLINE.patch / growth,
        liftHeight: BESIDE_HEADLINE.liftHeight / growth,
      };
      stage.style.setProperty("--tissue-radius", `${grown}px`);
    }
    const radius = stage.getBoundingClientRect().width / 2;
    const middle = { ...camera, x: 0, y: 0, scale: radius, turn: 0 };
    const [pinchX, pinchY] = project(middle, ...view.pinch, 0);
    stage.style.left = `${tipX - pinchX - radius - contentBox.left}px`;
    if (!stacked.matches) {
      const tipY = armBox.bottom - 0.02 * em;
      stage.style.top = `${tipY - pinchY - 0.72 * radius - contentBox.top}px`;
    }

    const canvasBox = canvas.getBoundingClientRect();
    const density = Math.min(window.devicePixelRatio, 2);
    canvas.width = Math.round(canvasBox.width * density);
    canvas.height = Math.round(canvasBox.height * density);

    camera.width = canvasBox.width;
    camera.height = canvasBox.height;
    camera.scale = canvasBox.width / 2.9;
    camera.x = 1.45 * camera.scale;
    camera.y = 1.22 * camera.scale;

    armX = armBox.left - canvasBox.left;
    armY = armBox.bottom - canvasBox.top;

    stage.dataset.ready = "true";
    renderer?.draw(camera);
  };

  const moveArm = (pose: number[], gap: number) => {
    links.forEach((link, i) => link.setAttribute("transform", linkTransform(pose, i)));
    gripper?.setAttribute("d", gripperShape(gap));
  };

  /** Moves the arm and its grip to a moment in the lift, in milliseconds. */
  const lift = (time: number) => {
    const height = view.liftHeight * (ramp(3000, 5400, time) - ramp(6500, 8100, time));
    const clearance = 0.17 * (1 - ramp(1950, 2700, time) + ramp(8350, 8900, time));
    const open = ramp(1300, 1900, time) - ramp(8900, 9500, time);
    const squeeze = ramp(2550, 3000, time) - ramp(8100, 8450, time);

    const holding = time > 2550 && time < 8450;
    if (holding && !liftGrip) {
      liftGrip = tissue.grab(...view.pinch, view.patch);
    } else if (!holding && liftGrip) {
      tissue.release(liftGrip);
      liftGrip = null;
    }

    const [homeX, homeY] = liftGrip?.home ?? view.pinch;
    const x = homeX - height / 6;
    if (liftGrip) {
      liftGrip.target = [x, homeY, height + 0.01];
      liftGrip.spread = [0.9 - 0.69 * squeeze, 0.9 - 0.36 * squeeze];
    }

    const [tipX, tipY] = project(camera, x, homeY, height + clearance + 0.01);
    const tip: Point = [
      ((tipX - armX) / em) * 100,
      ((armY - tipY) / em) * 100 - 1.5 - 5 * squeeze,
    ];
    const reached = reach(tip, view.handAngle, view.posture);

    const pose = QUESTION_MARK.map((angle, i) => {
      const unfold = 600 + view.stagger * i;
      const fold = 8900 + view.stagger * (LAST_LINK - i);
      const reaching = ramp(unfold, unfold + 1350, time) - ramp(fold, fold + 1200, time);
      return angle + (reached[i] - angle) * reaching;
    });

    moveArm(
      pose,
      GRIPPER.closed +
        (GRIPPER.open - GRIPPER.closed) * open -
        (GRIPPER.open - GRIPPER.holding) * squeeze,
    );
  };

  const followPointer = ({ grip, goal, released }: Drag, elapsed: number) => {
    const follow = 1 - Math.exp(-elapsed / 130);
    grip.target = grip.target.map((value, i) => value + (goal[i] - value) * follow) as Point3;
    if (released && Math.abs(grip.target[2] - goal[2]) < 0.012) {
      tissue.release(grip);
      drag = null;
    }
  };

  const drawFrame = (now: number) => {
    const elapsed = clamp(now - lastFrame, 0, 50);
    lastFrame = now;
    clock += elapsed;

    // The tissue turns slowly, and stops turning while something holds it.
    const lifting = liftTime < LIFT_LENGTH;
    sway += ((lifting || drag ? 0 : 1) - sway) * (1 - Math.exp(-elapsed / 400));
    camera.turn = reducedMotion.matches ? 0 : 0.2 * Math.sin(clock / 2600) * sway;

    if (drag) followPointer(drag, elapsed);
    if (lifting) {
      liftTime += elapsed;
      lift(liftTime);
    }

    // Once the tissue has settled, there is nothing to simulate.
    if (tissue.isMoving()) restlessFrames = 90;
    if (restlessFrames > 0) {
      restlessFrames -= 1;
      unsimulated += elapsed;
      while (unsimulated >= STEP_LENGTH) {
        unsimulated -= STEP_LENGTH;
        tissue.step();
      }
      renderer?.update();
    }
    renderer?.draw(camera);

    const keepGoing = onScreen && (!reducedMotion.matches || restlessFrames > 0);
    frameRequest = keepGoing ? requestAnimationFrame(drawFrame) : 0;
  };

  const wake = () => {
    if (frameRequest) return;
    lastFrame = performance.now();
    frameRequest = requestAnimationFrame(drawFrame);
  };

  const stopListening = new AbortController();
  const { signal } = stopListening;

  stage.addEventListener(
    "pointerdown",
    (event) => {
      const box = canvas.getBoundingClientRect();
      const grip = tissue.grab(...unproject(camera, event.clientX - box.left, event.clientY - box.top));
      if (!grip) return;

      if (drag) tissue.release(drag.grip);
      const rise = event.pointerType === "touch" ? 0.2 : 0;
      drag = {
        grip,
        start: [event.clientX, event.clientY],
        rest: [...grip.target],
        rise,
        goal: [...grip.home, grip.target[2] + rise],
        released: false,
      };
      stage.setPointerCapture(event.pointerId);
      wake();
    },
    { signal },
  );

  stage.addEventListener(
    "pointermove",
    (event) => {
      if (!drag || drag.released) return;
      const [x, y, height] = drag.rest;
      const across = (event.clientX - drag.start[0]) / camera.scale;
      const up = (drag.start[1] - event.clientY) / camera.scale / Math.cos(TILT);
      drag.goal = [
        x + clamp(across, -0.25, 0.25),
        y,
        clamp(height + up + drag.rise, height - 0.12, 0.34),
      ];
    },
    { signal },
  );

  for (const type of ["pointerup", "pointercancel"] as const) {
    stage.addEventListener(
      type,
      () => {
        if (!drag) return;
        drag.released = true;
        drag.goal = drag.rest;
      },
      { signal },
    );
  }

  // Phones can take the graphics context away while the page is in the background.
  canvas.addEventListener("webglcontextlost", (event) => event.preventDefault(), { signal });
  canvas.addEventListener(
    "webglcontextrestored",
    () => {
      renderer = createRenderer(canvas, tissue);
      renderer?.update();
      renderer?.draw(camera);
    },
    { signal },
  );

  const onResize = () => {
    measurePage();
    layOut();
  };
  window.addEventListener("resize", onResize, { signal });

  measurePage();
  renderer.update();
  const resized = new ResizeObserver(layOut);
  resized.observe(content);

  // Lift once each time the tissue comes into view.
  const visibility = new IntersectionObserver(
    (entries) => {
      const { isIntersecting, intersectionRatio } = entries[entries.length - 1];
      onScreen = isIntersecting;
      if (!onScreen) {
        readyToLift = true;
        return;
      }
      wake();
      if (readyToLift && intersectionRatio >= 0.3 && !reducedMotion.matches) {
        readyToLift = false;
        if (liftTime >= LIFT_LENGTH) liftTime = -PAUSE_BEFORE_LIFT;
      }
    },
    { threshold: [0, 0.3] },
  );
  visibility.observe(stage);

  return () => {
    cancelAnimationFrame(frameRequest);
    stopListening.abort();
    resized.disconnect();
    visibility.disconnect();
  };
}
