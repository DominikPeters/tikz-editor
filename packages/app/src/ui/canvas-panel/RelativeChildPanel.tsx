import { useState } from "react";
import type { NodeAnchorTarget } from "@tikz-editor/core/semantic/types";
import css from "./RelativeChildPanel.module.css";

export type RelativeNodeChoice = { id: string; name: string; anchors: NodeAnchorTarget[] };

type Props = {
  parent: RelativeNodeChoice;
  choices: readonly RelativeNodeChoice[];
  onPreview: (id: string | null) => void;
  onClose: () => void;
  onApply: (draft: { childId: string; anchor: string; dxPt: number; dyPt: number; text: string }) => string | null;
};

export function RelativeChildPanel({ parent, choices, onPreview, onClose, onApply }: Props) {
  const [childId, setChildId] = useState("");
  const [anchor, setAnchor] = useState(parent.anchors.some(point => point.anchor === "east") ? "east" : parent.anchors[0]?.anchor ?? "center");
  const [dx, setDx] = useState("12");
  const [dy, setDy] = useState("0");
  const [text, setText] = useState("node");
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);
  return <aside className={css.sidebar} aria-label="Relative child" data-testid="relative-child-panel">
    <header className={css.heading}><strong>Relative Child</strong><button type="button" onClick={onClose} aria-label="Close relative child panel">×</button></header>
    <p className={css.parent}>Parent: <strong>{parent.name || "Unnamed node"}</strong></p>
    <form className={css.form} onSubmit={event => {
      event.preventDefault();
      const dxPt = Number(dx), dyPt = Number(dy);
      if (!dx.trim() || !dy.trim() || !Number.isFinite(dxPt) || !Number.isFinite(dyPt)) return;
      const error = onApply({ childId, anchor, dxPt, dyPt, text });
      setFeedback({ text: error ?? "Binding applied.", error: error !== null });
    }}>
      <label>Child node<select value={childId} onChange={event => { setChildId(event.target.value); onPreview(event.target.value || null); setFeedback(null); }}>
        <option value="">Create a new node</option>
        {choices.map(choice => <option key={choice.id} value={choice.id}>{choice.name || `Unnamed node (${choice.id})`}</option>)}
      </select></label>
      {!childId ? <label>Node text<input value={text} onChange={event => { setText(event.target.value); }} /></label> : null}
      <label>Parent anchor<select value={anchor} onChange={event => { setAnchor(event.target.value); }}>
        {[...new Set(parent.anchors.map(point => point.anchor))].map(value => <option key={value}>{value}</option>)}
      </select></label>
      <div className={css.offsets}>
        <label>X offset (pt)<input type="number" step="any" required value={dx} onChange={event => { setDx(event.target.value); }} /></label>
        <label>Y offset (pt)<input type="number" step="any" required value={dy} onChange={event => { setDy(event.target.value); }} /></label>
      </div>
      <small>Positive X moves right; positive Y moves up.</small>
      <button type="submit">{childId ? "Bind child" : "Add child"}</button>
      {feedback ? <p role={feedback.error ? "alert" : "status"}>{feedback.text}</p> : null}
    </form>
  </aside>;
}
