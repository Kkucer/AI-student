import { Check, Minus } from "lucide-react";

export function TopicCheck({checked}: {checked: boolean | "mixed"}) {
  return <span className="ka-tick" data-checked={checked} aria-hidden="true">
    {checked === "mixed" ? <Minus size={12} strokeWidth={3}/> : checked && <Check size={12} strokeWidth={3}/>}
  </span>;
}
