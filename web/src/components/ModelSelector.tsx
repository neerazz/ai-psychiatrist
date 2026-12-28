export interface ModelOption {
  provider: string;
  model: string;
  label: string;
}

export function modelValue(model: ModelOption): string {
  return `${model.provider}:${model.model}`;
}

export function ModelSelector({
  models,
  value,
  onChange,
  disabled = false,
}: {
  models: ModelOption[];
  value: string;
  onChange(value: string): void;
  disabled?: boolean;
}) {
  return (
    <label className="model-control">
      <span>Model</span>
      <select
        aria-label="Model"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {models.map((model) => (
          <option key={modelValue(model)} value={modelValue(model)}>
            {model.label}
          </option>
        ))}
      </select>
    </label>
  );
}