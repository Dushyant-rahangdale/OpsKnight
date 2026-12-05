'use client';

import { FormField } from '@/components/ui';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';

const EMPTY_SELECT_VALUE = '__opsknight_empty_select__';

type CustomFieldInputProps = {
  field: {
    id: string;
    name: string;
    key: string;
    type: 'TEXT' | 'NUMBER' | 'DATE' | 'SELECT' | 'BOOLEAN' | 'URL' | 'EMAIL';
    required: boolean;
    defaultValue?: string | null;
    options?: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  value?: string;
  onChange: (value: string) => void;
  error?: string;
};

export default function CustomFieldInput({ field, value, onChange, error }: CustomFieldInputProps) {
  // Untouched (undefined) shows the default; once cleared (''), it stays empty.
  const shown = value ?? field.defaultValue ?? '';
  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>
  ) => {
    onChange(e.target.value);
  };

  const renderInput = () => {
    switch (field.type) {
      case 'TEXT':
        return (
          <FormField
            type="input"
            inputType="text"
            label={field.name}
            value={shown}
            onChange={handleChange}
            required={field.required}
            error={error}
          />
        );

      case 'NUMBER':
        return (
          <FormField
            type="input"
            inputType="number"
            label={field.name}
            value={shown}
            onChange={handleChange}
            required={field.required}
            error={error}
          />
        );

      case 'DATE':
        return (
          <FormField
            type="input"
            inputType="date"
            label={field.name}
            value={shown}
            onChange={handleChange}
            required={field.required}
            error={error}
          />
        );

      case 'SELECT': {
        const options = Array.isArray(field.options) ? field.options : [];
        const validOptions = options.filter(
          (opt): opt is string => typeof opt === 'string' && opt.length > 0
        );
        const selectValue =
          shown && validOptions.includes(shown)
            ? shown
            : field.required
              ? undefined
              : EMPTY_SELECT_VALUE;
        return (
          <div>
            <label
              htmlFor={`custom-field-${field.id}`}
              className="mb-1.5 block text-xs font-medium text-foreground"
            >
              {field.name} {field.required && <span className="text-destructive">*</span>}
            </label>
            <Select
              value={selectValue}
              onValueChange={next => onChange(next === EMPTY_SELECT_VALUE ? '' : next)}
              required={field.required}
            >
              <SelectTrigger
                id={`custom-field-${field.id}`}
                aria-label={field.name}
                className="h-9 rounded-md border-border bg-background text-xs font-medium transition-colors hover:border-foreground/25"
              >
                <SelectValue placeholder="Select an option..." />
              </SelectTrigger>
              <SelectContent className="pointer-events-auto">
                {!field.required && (
                  <SelectItem value={EMPTY_SELECT_VALUE} className="text-xs text-muted-foreground">
                    None
                  </SelectItem>
                )}
                {validOptions.map(opt => (
                  <SelectItem key={opt} value={opt} className="text-xs">
                    {opt}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {error && <p className="mt-1 text-xs text-destructive">{error}</p>}
          </div>
        );
      }

      case 'BOOLEAN':
        return (
          <div>
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 'var(--spacing-2)',
                fontSize: 'var(--font-size-sm)',
                fontWeight: 'var(--font-weight-medium)',
              }}
            >
              <input
                type="checkbox"
                checked={shown === 'true'}
                onChange={e => onChange(e.target.checked ? 'true' : 'false')}
              />
              {field.name}
              {field.required && <span style={{ color: 'var(--color-error)' }}>*</span>}
            </label>
            {error && (
              <p
                style={{
                  fontSize: 'var(--font-size-xs)',
                  color: 'var(--color-error)',
                  marginTop: 'var(--spacing-1)',
                }}
              >
                {error}
              </p>
            )}
          </div>
        );

      case 'URL':
        return (
          <FormField
            type="input"
            inputType="url"
            label={field.name}
            value={shown}
            onChange={handleChange}
            required={field.required}
            error={error}
            placeholder="https://example.com"
          />
        );

      case 'EMAIL':
        return (
          <FormField
            type="input"
            inputType="email"
            label={field.name}
            value={shown}
            onChange={handleChange}
            required={field.required}
            error={error}
            placeholder="user@example.com"
          />
        );

      default:
        return null;
    }
  };

  return <div>{renderInput()}</div>;
}
