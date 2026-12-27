import { DropdownMenu, type DropdownOption } from "../DropdownMenu";
import "./analysisControls.css";

type Props = {
  name: string;
  value: string;
  options: DropdownOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  active?: boolean;
};

export function AnalysisSelect({ name, value, options, ...props }: Props) {
  const current = options.find(item => item.value === value);
  return <DropdownMenu className="db-analysis-select" ariaLabel={name}
    title={current?.label ?? value} value={value}
    options={current || !value ? options : [...options, { value, label:value }]}
    {...props} />;
}
