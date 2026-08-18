/**
 * SuggestionCard — an actionable job pill for the launcher (engine primitive).
 * Seal + one line of job; clicking dispatches the suggestion into the
 * composer. Suggestions are visibly suggestions, never fake history.
 */
import type { ReactElement } from "react";
import { Seal } from "./Seal";
import type { SealName } from "./engineLogic";

interface Props {
  agent: SealName;
  text: string;
  onPick: (text: string) => void;
}

export function SuggestionCard({ agent, text, onPick }: Props): ReactElement {
  return (
    <button type="button" className="eng-pill" onClick={() => onPick(text)}>
      <Seal name={agent} size={19} />
      {text}
    </button>
  );
}
