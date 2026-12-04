// The headline's question mark is a robot arm: a base, four links and a two-finger gripper.
// Lengths are hundredths of an em. Joint angles are in degrees, counter-clockwise from the right.

import type { Point } from "./tissue";

const BASE_HEIGHT = 69;
const LINKS = [49, 43, 45, 49];
export const LAST_LINK = LINKS.length - 1;
const LINK_WIDTHS = [20, 17.5, 15.5, 14, 12.5];
const FINGER_LENGTH = 26;
const FINGER_WIDTH = 6;

const JOINT_RADII = [13.5, 12.5, 11.5, 10.5];
const JOINT_HOLE = 0.37;

/** The pose that draws a question mark. */
export const QUESTION_MARK = [42, 88, 158, 222];

/** Half the gap between the fingers. */
export const GRIPPER = { closed: 0.8, holding: 3.6, open: 12 };

const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** The base, cut away around the first joint's hole. */
export function baseShape() {
  const hole = JOINT_RADII[0] * JOINT_HOLE;
  return `M-10 -41V${-BASE_HEIGHT}H${-hole}A${hole} ${hole} 0 0 0 ${hole} ${-BASE_HEIGHT}H10V-41Z`;
}

/** A tapered link, cut away around the holes at both ends, with a slot in the middle. */
export function linkShape(link: number) {
  const isLast = link === LAST_LINK;
  // The last link runs slightly into the gripper, so no gap shows between them.
  const length = LINKS[link] - (isLast ? FINGER_LENGTH - 2 : 0);
  const start = LINK_WIDTHS[link] / 2;
  const end = LINK_WIDTHS[link + 1] / 2;
  const hole = JOINT_RADII[link] * JOINT_HOLE;
  const nextHole = isLast ? 0 : JOINT_RADII[link + 1] * JOINT_HOLE;

  const bar =
    `M0 ${-start}L${length} ${-end}V${-nextHole}A${nextHole} ${nextHole} 0 0 0 ${length} ${nextHole}` +
    `V${end}L0 ${start}V${hole}A${hole} ${hole} 0 0 0 0 ${-hole}Z`;
  const slot = `M${length * 0.42} -1.7H${length * 0.6}a1.7 1.7 0 0 1 0 3.4H${length * 0.42}a1.7 1.7 0 0 1 0 -3.4Z`;

  return isLast ? bar : bar + slot;
}

/** The ring around a joint's hole. */
export function jointRing(joint: number) {
  const radius = JOINT_RADII[joint];
  return { r: (radius * (1 + JOINT_HOLE)) / 2, strokeWidth: radius * (1 - JOINT_HOLE) };
}

export function gripperShape(gap: number) {
  const finger = gap + FINGER_WIDTH / 2;
  const palm = gap + FINGER_WIDTH;
  const start = LINKS[LAST_LINK] - FINGER_LENGTH;
  return `M${start} ${-finger}h${FINGER_LENGTH}M${start} ${finger}h${FINGER_LENGTH}M${start + 3} ${-palm}V${palm}`;
}

/** Places a link at the end of the one before it. */
export function linkTransform(pose: number[], link: number) {
  const position = link === 0 ? `0 ${-BASE_HEIGHT}` : `${LINKS[link - 1]} 0`;
  const turn = pose[link] - (link === 0 ? 0 : pose[link - 1]);
  return `translate(${position}) rotate(${-turn})`;
}

/**
 * Finds the pose that puts the fingertips on a point with the hand at a set angle.
 * The arm has one joint more than it needs, so it also stays close to a relaxed posture.
 */
export function reach(tip: Point, handAngle: number, posture: number[]) {
  const wristX = tip[0] - LINKS[LAST_LINK] * Math.cos(radians(handAngle));
  const wristY = tip[1] - LINKS[LAST_LINK] * Math.sin(radians(handAngle)) - BASE_HEIGHT;
  const relaxed = posture.map(radians);
  const angles = [...relaxed];

  // Damped least squares, with the pull towards the relaxed posture kept off the wrist.
  for (let pass = 0; pass < 60; pass += 1) {
    const x = angles.map((angle, i) => LINKS[i] * Math.cos(angle));
    const y = angles.map((angle, i) => LINKS[i] * Math.sin(angle));
    const pull = angles.map((angle, i) => (relaxed[i] - angle) * 0.15);

    let errorX = wristX;
    let errorY = wristY;
    let xx = 30;
    let xy = 0;
    let yy = 30;
    for (let i = 0; i < angles.length; i += 1) {
      errorX -= x[i] - y[i] * pull[i];
      errorY -= y[i] + x[i] * pull[i];
      xx += y[i] * y[i];
      xy -= x[i] * y[i];
      yy += x[i] * x[i];
    }

    const determinant = xx * yy - xy * xy;
    const stepX = (yy * errorX - xy * errorY) / determinant;
    const stepY = (xx * errorY - xy * errorX) / determinant;
    for (let i = 0; i < angles.length; i += 1) {
      angles[i] += x[i] * stepY - y[i] * stepX + pull[i];
    }
  }

  return [...angles.map((angle) => (angle * 180) / Math.PI), handAngle];
}
