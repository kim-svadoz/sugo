import { cn } from "../lib/utils.js";

export function SettingsSwitch({ checked, label, disabled, onToggle }: {
  checked: boolean;
  label: string;
  disabled?: boolean;
  onToggle: () => void;
}) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={onToggle}
    className={cn("settings-switch relative block h-[16px] w-[28px] shrink-0 rounded-full border transition-colors disabled:opacity-40", checked ? "border-cyan-300/60 bg-cyan-400/25" : "border-white/15 bg-white/[0.04]")}>
    <span className={cn("absolute top-[2px] size-[10px] rounded-full transition-all", checked ? "left-[14px] bg-cyan-200" : "left-[2px] bg-slate-500")} />
  </button>;
}
