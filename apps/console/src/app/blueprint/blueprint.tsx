"use client";

import { useEffect, useRef } from "react";
import { BLUEPRINT_MARKUP } from "./blueprint-markup";
import { mountBlueprint } from "./blueprint-runtime";
import "./blueprint.css";

/**
 * The interactive blueprint: architecture stack and business flow. The diagram code is plain DOM
 * (blueprint-runtime.js), so this component only puts the static markup in place and mounts it.
 * The markup is set again on every mount, so React's development double-mount can't duplicate controls.
 */
export function Blueprint() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    node.innerHTML = BLUEPRINT_MARKUP;
    const unmount = mountBlueprint();
    return () => {
      unmount();
      node.innerHTML = "";
    };
  }, []);
  return <div ref={root} className="bp bp-bleed" data-testid="blueprint" />;
}
