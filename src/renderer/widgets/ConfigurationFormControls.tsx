import React, { useId } from 'react';

interface BaseFieldProps {
  label: string;
  hint?: string;
}

export function ConfigTextField({ label, hint, value, onChange, placeholder, type = 'text', autoComplete }: BaseFieldProps & {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: 'text' | 'date' | 'password';
  autoComplete?: string;
}) {
  const id = useId();
  return (
    <label className="configuration-field" htmlFor={id}>
      <span>{label}</span>
      <input id={id} type={type} value={value} placeholder={placeholder} autoComplete={autoComplete} onChange={(event) => onChange(event.target.value)} />
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function ConfigNumberField({ label, hint, value, onChange, min, max, step = 1, unit }: BaseFieldProps & {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
}) {
  const id = useId();
  return (
    <label className="configuration-field configuration-number-field" htmlFor={id}>
      <span>{label}</span>
      <span className="configuration-number-input">
        <input
          id={id}
          type="number"
          value={value}
          min={min}
          max={max}
          step={step}
          onChange={(event) => onChange(Number(event.target.value))}
        />
        {unit && <em>{unit}</em>}
      </span>
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function ConfigTextArea({ label, hint, value, onChange, placeholder, rows = 3 }: BaseFieldProps & {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  rows?: number;
}) {
  const id = useId();
  return (
    <label className="configuration-field configuration-textarea-field" htmlFor={id}>
      <span>{label}</span>
      <textarea id={id} rows={rows} value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} />
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function ConfigToggle({ label, hint, checked, onChange }: BaseFieldProps & {
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  const id = useId();
  return (
    <label className="configuration-toggle" htmlFor={id}>
      <span>
        <strong>{label}</strong>
        {hint && <small>{hint}</small>}
      </span>
      <input id={id} type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <i aria-hidden="true" />
    </label>
  );
}
