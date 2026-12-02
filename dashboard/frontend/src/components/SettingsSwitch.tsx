import { cn } from "../lib/utils.js";

export function SettingsSwitch({ checked, label, disabled, onToggle }: {
  checked: boolean;
  label: string;
  disabled?: boolean;
  onToggle: () => void;
}) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={onToggle}
    className={cn("relative h-6 w-11 shrink-0 border transition-colors disabled:opacity-40", checked ? "border-cyan-300/60 bg-cyan-400/25" : "border-white/15 bg-white/[0.04]")}>
    <span className={cn("absolute top-[3px] h-4 w-4 transition-all", checked ? "left-[23px] bg-cyan-200" : "left-[3px] bg-slate-500")} />
  </button>;
}
