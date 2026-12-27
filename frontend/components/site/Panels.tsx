"use client";

import { useState } from "react";
import { Aurora } from "@/components/Aurora";

/** Four tall panels; the one under the pointer (or focused, or tapped) opens and reads itself out. */
export function Panels({ items }: { items: { title: string; body: string; palette: number; action?: React.ReactNode }[] }) {
  const [active, setActive] = useState(0);
  return (
    <div className="site-panels">
      {items.map((item, i) => (
        <article key={item.title} className="site-panel" data-active={active === i} onPointerEnter={(e) => e.pointerType === "mouse" && setActive(i)}>
          {/* The light is always drawn at full width and cropped, so opening a panel never repaints it. */}
          <Aurora seed={`panel-${i * 3 + 1}`} palette={item.palette} freq={3.8} className="site-panel-light" />
          <div className="site-panel-copy">
            <span className="site-panel-number">{String(i + 1).padStart(2, "0")}</span>
            <h3>{item.title}</h3>
            <div id={`panel-${i}`} className="site-panel-body" hidden={active !== i}>
              <p>
                {item.body.split(" ").map((word, n) => (
                  <span key={n}>
                    <span className="site-word" style={{ animationDelay: `${170 + n * 24}ms` }}>{word}</span>{" "}
                  </span>
                ))}
              </p>
            </div>
            {item.action && <div className="site-panel-action" hidden={active !== i}>{item.action}</div>}
          </div>
          <button
            type="button"
            className="absolute inset-0 cursor-pointer"
            aria-expanded={active === i}
            aria-controls={`panel-${i}`}
            aria-label={item.title}
            onClick={() => setActive(i)}
            onFocus={() => setActive(i)}
          />
        </article>
      ))}
    </div>
  );
}
