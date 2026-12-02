import { useEffect, useState } from 'react';
import { formatChainage, parseChainageInput } from '../lib/chainage';

interface ChainageInputProps {
  id?: string;
  label?: string;
  value: number | null;
  onChange: (metres: number | null) => void;
  placeholder?: string;
  disabled?: boolean;
}

export function ChainageInput({
  id,
  label,
  value,
  onChange,
  placeholder = '12+300',
  disabled = false,
}: ChainageInputProps) {
  const [text, setText] = useState<string>(() => (value !== null ? formatChainage(value) : ''));

  useEffect(() => {
    setText(value !== null ? formatChainage(value) : '');
  }, [value]);

  function handleChange(next: string) {
    setText(next);
    const parsed = parseChainageInput(next);
    onChange(parsed);
  }

  function handleBlur() {
    const parsed = parseChainageInput(text);
    if (parsed !== null) {
      setText(formatChainage(parsed));
    }
  }

  return (
    <div className="field">
      {label && <label htmlFor={id}>{label}</label>}
      <input
        id={id}
        type="text"
        className="input mono"
        value={text}
        onChange={(e) => handleChange(e.target.value)}
        onBlur={handleBlur}
        placeholder={placeholder}
        disabled={disabled}
      />
    </div>
  );
}
