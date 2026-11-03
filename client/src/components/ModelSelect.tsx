import type { ModelOption } from '../types';

interface Props {
  value: string;
  onChange: (v: string) => void;
  options: ModelOption[];
  custom: string[];
  autoLabel: string;
  title?: string;
}

/** Dropdown of Claude Code model aliases plus the user's custom model names. */
export function ModelSelect({ value, onChange, options, custom, autoLabel, title }: Props) {
  const known = new Set([...options.map((o) => o.id), ...custom]);
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} title={title}>
      <option value="">{autoLabel}</option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>{o.label} — {o.note}</option>
      ))}
      {custom.length > 0 && (
        <optgroup label="Custom">
          {custom.map((c) => <option key={c} value={c}>{c}</option>)}
        </optgroup>
      )}
      {value && !known.has(value) && <option value={value}>{value}</option>}
    </select>
  );
}
