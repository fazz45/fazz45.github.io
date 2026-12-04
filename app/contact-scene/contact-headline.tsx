import { useEffect, useRef } from "react";
import {
  baseShape,
  GRIPPER,
  gripperShape,
  jointRing,
  LAST_LINK,
  linkShape,
  linkTransform,
  QUESTION_MARK,
} from "./arm";
import { startScene } from "./scene";

function ArmLink({ link }: { link: number }) {
  return (
    <g className="arm-link" transform={linkTransform(QUESTION_MARK, link)}>
      <path d={linkShape(link)} fillRule="evenodd" />
      <circle className="arm-joint" {...jointRing(link)} />
      {link < LAST_LINK ? (
        <ArmLink link={link + 1} />
      ) : (
        <path className="arm-gripper" d={gripperShape(GRIPPER.closed)} />
      )}
    </g>
  );
}

export function ContactHeadline() {
  const armRef = useRef<SVGSVGElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!stageRef.current || !armRef.current) return;
    return startScene(stageRef.current, armRef.current);
  }, []);

  return (
    <>
      <h2>
        Have a hard <br />
        robotics <br className="contact-phone-break" />
        <span className="contact-headline-end">
          problem
          <span className="contact-question">
            <span className="contact-question-text">?</span>
            <svg ref={armRef} viewBox="0 -100 100 100" aria-hidden="true">
              <circle className="arm-dot" cy="-13" r="14" />
              <path d={baseShape()} />
              <ArmLink link={0} />
            </svg>
          </span>
        </span>
      </h2>
      <div ref={stageRef} className="tissue-stage" aria-hidden="true">
        <canvas />
        <p>
          Live soft-tissue simulation. <span className="tissue-hint-mouse">Drag it.</span>
          <span className="tissue-hint-touch">Touch it.</span>
        </p>
      </div>
    </>
  );
}
