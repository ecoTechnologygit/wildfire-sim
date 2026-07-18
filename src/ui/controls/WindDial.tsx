import { useRef, useState } from 'react';
import { compass16 } from '../format';

interface WindDialBadge {
  text: string;
  className: string;
  title: string;
}

interface WindDialProps {
  fromDeg: number;
  speedMps: number;
  /** Optional inline provenance badge rendered in the readout (e.g. "SPREAD + RISK"). */
  badge?: WindDialBadge;
  onChange(fromDeg: number): void;
}

/**
 * Interactive compass: drag to set wind direction. The arrow shows where the
 * wind BLOWS TOWARD; the readout uses meteorological FROM convention.
 */
export function WindDial({ fromDeg, speedMps, badge, onChange }: WindDialProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [dragging, setDragging] = useState(false);

  const applyPointer = (clientX: number, clientY: number) => {
    const el = svgRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const dx = clientX - (rect.left + rect.width / 2);
    const dy = clientY - (rect.top + rect.height / 2);
    const toward = (Math.atan2(dx, -dy) * (180 / Math.PI) + 360) % 360;
    onChange((Math.round(((toward + 180) % 360) / 5) * 5) % 360);
  };

  const toward = (fromDeg + 180) % 360;
  const ticks = [];
  for (let d = 0; d < 360; d += 15) {
    const major = d % 90 === 0;
    ticks.push(
      <line
        key={d}
        x1={0}
        y1={-60}
        x2={0}
        y2={major ? -52 : -56}
        transform={`rotate(${d})`}
        className={major ? 'dial-tick major' : 'dial-tick'}
      />,
    );
  }

  return (
    <div className="dial-wrap">
      <svg
        ref={svgRef}
        className={`dial${dragging ? ' is-dragging' : ''}`}
        viewBox="-74 -74 148 148"
        width={148}
        height={148}
        role="slider"
        aria-label="Wind direction (from)"
        aria-valuemin={0}
        aria-valuemax={359}
        aria-valuenow={Math.round(fromDeg)}
        tabIndex={0}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          setDragging(true);
          applyPointer(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => dragging && applyPointer(e.clientX, e.clientY)}
        onPointerUp={(e) => {
          e.currentTarget.releasePointerCapture(e.pointerId);
          setDragging(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') onChange((fromDeg + 355) % 360);
          if (e.key === 'ArrowRight') onChange((fromDeg + 5) % 360);
        }}
      >
        <circle r={64} className="dial-face" />
        <circle r={60} className="dial-ring" />
        {ticks}
        <text x={0} y={-38} className="dial-cardinal">N</text>
        <text x={41} y={4} className="dial-cardinal">E</text>
        <text x={0} y={46} className="dial-cardinal">S</text>
        <text x={-41} y={4} className="dial-cardinal">W</text>
        <g transform={`rotate(${toward})`} className="dial-arrow">
          <line x1={0} y1={22} x2={0} y2={-20} />
          <polygon points="0,-34 -7,-18 7,-18" />
          <line x1={-6} y1={22} x2={6} y2={22} />
        </g>
        <circle r={3} className="dial-hub" />
      </svg>
      <div className="dial-readout">
        {badge && (
          <span className={`badge ${badge.className}`} title={badge.title}>
            {badge.text}
          </span>
        )}
        <span className="dial-deg">
          FROM {String(Math.round(fromDeg)).padStart(3, '0')}° {compass16(fromDeg)}
        </span>
        <span className="dial-speed">{speedMps.toFixed(1)} M/S</span>
      </div>
    </div>
  );
}
