interface SliderBadge {
  text: string;
  className: string;
  title: string;
}

interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  disabled?: boolean;
  /** Optional inline provenance badge rendered next to the label (e.g. "SPREAD + RISK"). */
  badge?: SliderBadge;
  onChange(value: number): void;
}

export function Slider({ label, value, min, max, step, display, disabled, badge, onChange }: SliderProps) {
  return (
    <label className={`slider${disabled ? ' is-disabled' : ''}`}>
      <span className="slider-head">
        <span className="slider-label-group">
          <span className="slider-label">{label}</span>
          {badge && (
            <span className={`badge ${badge.className}`} title={badge.title}>
              {badge.text}
            </span>
          )}
        </span>
        <span className="slider-value">{display}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}
