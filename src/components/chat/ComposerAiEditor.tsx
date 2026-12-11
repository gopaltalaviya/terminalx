import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { Check, Copy, Sparkles, X } from "@/icons";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/controls";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { OnyxSelect } from "@/components/ui/select";
import {
  aiEditorModelLabel,
  aiEditorProvider,
  applyChoices,
  trackedChanges,
  withSelection,
  type AiEdit,
  type AiEditorBackend,
  type AiEditStyle,
  type DraftSelection,
  type TrackedChange,
  type TrackedChanges,
} from "@/lib/aiEdit";
import { cn } from "@/lib/cn";
import { getPrefs, subscribePrefs } from "@/lib/prefs";
import { copyText } from "@/lib/clipboard";

type Mode = "fix" | "style" | "translate";

const STYLES: { value: AiEditStyle; label: string; hint: string }[] = [
  { value: "clear", label: "Clear prompt", hint: "A direct request to the agent" },
  { value: "improve", label: "Improve prompt", hint: "Goal, context and acceptance criteria" },
  { value: "short", label: "Short", hint: "As brief as possible" },
  { value: "detailed", label: "Detailed", hint: "Fuller, more precise wording" },
  { value: "formal", label: "Formal", hint: "A professional tone" },
  { value: "friendly", label: "Friendly", hint: "A warm tone" },
];

const LANGUAGES = ["English", "Hindi", "Gujarati", "Spanish", "French", "German", "Portuguese", "Arabic", "Russian", "Japanese", "Korean", "Chinese (Simplified)"];

interface Done {
  state: "done";
  /** The whole draft when it asked, so an edited draft is never overwritten. */
  draft: string;
  source: string;
  result: string;
  mode: Mode;
  model: string;
  apply: (edited: string) => string;
}

type Run =
  | { state: "idle" }
  | { state: "running"; id: string }
  | Done
  | { state: "failed"; message: string };

const ACTION: Record<Mode, string> = { fix: "Check my text", style: "Rewrite", translate: "Translate" };

const aiEditorModel = () => getPrefs().aiEditorModel;

/** A change as words, for its buttons' names: "teh to the", "add .", "remove very". */
function describeChange(change: TrackedChange): string {
  const shown = (text: string) => text.trim() || (text.includes("\n") ? "line break" : "space");
  if (change.removed && change.added) return `${shown(change.removed)} to ${shown(change.added)}`;
  return change.added ? `add ${shown(change.added)}` : `remove ${shown(change.removed)}`;
}

/** The edit in place, as it will apply: a rejected change shows the original words. Never colour alone. */
function ResultText({ changes, accepted }: { changes: TrackedChanges; accepted: ReadonlySet<number> }) {
  return (
    <p className="whitespace-pre-wrap break-words" data-testid="ai-editor-diff">
      {changes.pieces.map((piece, index) => {
        if (piece.kind === "same") return <span key={index}>{piece.text}</span>;
        const { change } = piece;
        if (!accepted.has(change.id)) return <span key={index}>{change.removed}</span>;
        return (
          <span key={index}>
            {change.removed && (
              <>
                <span className="sr-only">removed: </span>
                <del className="text-destructive line-through">{change.removed}</del>
              </>
            )}
            {change.added && (
              <>
                <span className="sr-only">added: </span>
                <ins className="text-add underline underline-offset-2">{change.added}</ins>
              </>
            )}
          </span>
        );
      })}
    </p>
  );
}

function ChangeList({ changes, accepted, onChange }: { changes: TrackedChange[]; accepted: ReadonlySet<number>; onChange: (id: number, accept: boolean) => void }) {
  return (
    <ul aria-label="Suggested changes" className="mb-2 max-h-36 space-y-0.5 overflow-y-auto" data-testid="ai-editor-changes">
      {changes.map((change, index) => {
        const name = `change ${index + 1}: ${describeChange(change)}`;
        const on = accepted.has(change.id);
        return (
          <li key={change.id} className="flex min-w-0 items-center gap-1.5 rounded-md px-1 py-0.5 text-xs">
            <span className={cn("min-w-0 flex-1 truncate", !on && "text-muted-foreground")}>
              {change.removed.trim() && <del className="text-destructive line-through">{change.removed.trim()}</del>}
              {change.removed.trim() && change.added.trim() && <span aria-hidden className="px-1 text-muted-foreground">→</span>}
              {change.added.trim() && <ins className="text-add no-underline">{change.added.trim()}</ins>}
              {!change.removed.trim() && !change.added.trim() && describeChange(change)}
            </span>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={`Accept ${name}`}
              aria-pressed={on}
              className={cn(on ? "text-add" : "text-muted-foreground")}
              onClick={() => onChange(change.id, true)}
            >
              <Check aria-hidden />
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={`Reject ${name}`}
              aria-pressed={!on}
              className={cn(!on ? "text-destructive" : "text-muted-foreground")}
              onClick={() => onChange(change.id, false)}
            >
              <X aria-hidden />
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Fix, restyle or translate the draft, or only its selected text. Opening on
 * Fix starts checking at once. The result is a suggestion: each change is
 * accepted or rejected, and nothing reaches the draft until the person applies
 * it. A draft edited meanwhile is never overwritten.
 */
export function ComposerAiEditor({ draft, selection = null, backend, disabled, reason, open, onOpenChange, onApply, onApplyAndSend, canSend, hideTrigger = false }: {
  draft: string;
  /** Selected text in the draft: only it is checked and replaced. */
  selection?: DraftSelection | null;
  backend: AiEditorBackend | null;
  disabled: boolean;
  /** Why it can't be used now. */
  reason: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The whole new draft. */
  onApply: (text: string) => void;
  onApplyAndSend: (text: string) => void;
  canSend: boolean;
  /** Hide the inline toolbar button when folded into the narrow overflow menu while keeping the popover mounted. */
  hideTrigger?: boolean;
}) {
  const [mode, setMode] = useState<Mode>("fix");
  const [style, setStyle] = useState<AiEditStyle>("clear");
  const [language, setLanguage] = useState("English");
  const [run, setRun] = useState<Run>({ state: "idle" });
  const [copied, setCopied] = useState(false);
  const [rejected, setRejected] = useState<ReadonlySet<number>>(() => new Set());
  const current = useRef<string | null>(null);
  const mainAction = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const model = useSyncExternalStore(subscribePrefs, aiEditorModel, aiEditorModel);
  // A selection belongs to the draft it was made in: once that changes, the whole draft is used.
  const [selectedIn, setSelectedIn] = useState<{ selection: DraftSelection | null; draft: string }>({ selection, draft });
  if (selectedIn.selection !== selection) setSelectedIn({ selection, draft });
  const liveSelection = selectedIn.selection === selection && selectedIn.draft !== draft ? null : selection;
  const scope = withSelection(draft, liveSelection);

  const stop = () => {
    if (current.current) backend?.cancel(current.current);
    current.current = null;
  };
  useEffect(() => () => {
    if (current.current) backend?.cancel(current.current);
    current.current = null;
  }, [backend]);
  useEffect(() => {
    if (open) return;
    if (current.current) backend?.cancel(current.current);
    current.current = null;
    setRun({ state: "idle" });
    setCopied(false);
  }, [open, backend]);

  const start = async (asked: Mode = mode) => {
    const { source, apply } = withSelection(draft, liveSelection);
    if (!backend || !source.trim()) return;
    stop();
    const id = crypto.randomUUID();
    const edit: AiEdit = asked === "fix" ? { kind: "fix" } : asked === "style" ? { kind: "style", style } : { kind: "translate", language };
    const checkedWith = aiEditorModelLabel(getPrefs().aiEditorModel);
    current.current = id;
    setCopied(false);
    setRejected(new Set());
    setRun({ state: "running", id });
    try {
      const result = await backend.run(edit, source, id);
      if (current.current !== id) return;
      current.current = null;
      setRun({ state: "done", draft, source, result, mode: asked, model: checkedWith, apply });
    } catch (error) {
      if (current.current !== id) return;
      current.current = null;
      setRun({ state: "failed", message: String(error) });
    }
  };

  // Opening on Fix starts checking at once: the person asked for it by opening.
  const wasOpen = useRef(false);
  useEffect(() => {
    const opened = open && !wasOpen.current;
    wasOpen.current = open;
    if (opened && mode === "fix" && !disabled) void start("fix");
    // Only the moment it opens starts a check.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const choose = (next: Mode) => {
    stop();
    setMode(next);
    setRun({ state: "idle" });
  };

  const done = run.state === "done" ? run : null;
  const stale = !!done && done.draft !== draft;
  const unchanged = !!done && done.result === done.source;
  const changes = useMemo(() => (done && done.mode !== "translate" ? trackedChanges(done.source, done.result) : null), [done]);
  const accepted = useMemo(() => new Set((changes?.list ?? []).map((change) => change.id).filter((id) => !rejected.has(id))), [changes, rejected]);
  const usable = !!done && !stale && !unchanged;
  const chosenText = done ? done.apply(changes ? applyChoices(changes, accepted) : done.result) : "";
  const allText = done ? done.apply(done.result) : "";
  const noneAccepted = !!changes && accepted.size === 0;

  // The main action holds focus as it changes (Check → Cancel → Apply), so Enter always means the next step.
  useEffect(() => {
    if (!open) return;
    const active = document.activeElement;
    if (!active || active === document.body || panel.current?.contains(active)) mainAction.current?.focus({ preventScroll: true });
  }, [open, run.state]);

  const applySelected = () => {
    if (usable && !noneAccepted) onApply(chosenText);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
    const target = event.target as HTMLElement;
    // A focused button, radio or list answers Enter itself.
    if (target !== event.currentTarget && target.closest("button, [role=radio], [role=combobox], [role=option], input, textarea")) return;
    if (!usable) return;
    event.preventDefault();
    applySelected();
  };

  const status = run.state === "running"
    ? `Checking with ${aiEditorModelLabel(model)}…`
    : run.state === "failed"
      ? null
      : done && stale
        ? null
        : done && unchanged
          ? "Looks good. Nothing to change."
          : done && changes
            ? `${changes.list.length} ${changes.list.length === 1 ? "suggestion" : "suggestions"}`
            : null;

  return (
    <Popover open={open} onOpenChange={(next) => (next && disabled && !hideTrigger ? undefined : onOpenChange(next))}>
      <PopoverTrigger asChild>
        {hideTrigger ? (
          <span aria-hidden className="sr-only" />
        ) : (
          // aria-disabled, not disabled: the button stays focusable and hoverable so its reason can be read.
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-7 shrink-0 rounded-full text-muted-foreground hover:bg-veil-raised hover:text-foreground aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground"
            aria-label="AI Editor"
            title={reason ?? "AI Editor: fix, restyle or translate"}
            aria-disabled={disabled || undefined}
            data-testid="ai-editor"
          >
            <Sparkles className="size-3.5" aria-hidden />
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent
        ref={panel}
        label="AI Editor"
        side="top"
        align="end"
        className="w-[min(26rem,calc(100vw-2rem))]"
        data-testid="ai-editor-panel"
        onOpenAutoFocus={(event) => {
          // The main action, not the close button.
          event.preventDefault();
          mainAction.current?.focus({ preventScroll: true });
        }}
        onKeyDown={onKeyDown}
      >
        <Segmented<Mode>
          aria-label="What to do"
          className="mb-2 w-full"
          value={mode}
          onChange={choose}
          options={[{ value: "fix", label: "Fix" }, { value: "style", label: "Style" }, { value: "translate", label: "Translate" }]}
        />
        {mode === "style" && (
          <div role="radiogroup" aria-label="Style" className="mb-2 flex flex-wrap gap-1">
            {STYLES.map((option) => (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={style === option.value}
                title={option.hint}
                onClick={() => { stop(); setStyle(option.value); setRun({ state: "idle" }); }}
                className={cn("rounded-full px-2.5 py-0.5 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40", style === option.value ? "bg-accent text-accent-foreground" : "bg-veil-raised text-muted-foreground hover:bg-veil-strong hover:text-foreground")}
              >
                {option.label}
              </button>
            ))}
          </div>
        )}
        {mode === "translate" && (
          <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
            <span className="shrink-0">Into</span>
            <OnyxSelect
              variant="compact"
              aria-label="Into"
              value={language}
              onValueChange={(next) => {
                stop();
                setLanguage(next);
                setRun({ state: "idle" });
              }}
              options={LANGUAGES.map((name) => ({ value: name, label: name }))}
              className="h-7 min-w-0 flex-1 border-border-control bg-well text-xs"
            />
          </div>
        )}
        {/* One box: the text, then the result in its place. */}
        <div className="mb-2 rounded-md bg-well p-2 text-xs leading-relaxed">
          <div className="mb-1 text-2xs font-medium text-muted-foreground">
            {done ? "Result" : scope.partial ? "Selected text" : "Your draft"}
          </div>
          <div className="max-h-52 overflow-y-auto" aria-busy={run.state === "running" || undefined}>
            {done && changes ? (
              <ResultText changes={changes} accepted={accepted} />
            ) : done ? (
              <p className="whitespace-pre-wrap break-words">{done.result}</p>
            ) : (
              <p className={cn("whitespace-pre-wrap break-words", run.state === "running" && "text-muted-foreground")}>{scope.source}</p>
            )}
          </div>
        </div>
        {usable && changes && changes.list.length > 1 && (
          <ChangeList
            changes={changes.list}
            accepted={accepted}
            onChange={(id, accept) => setRejected((before) => {
              const next = new Set(before);
              if (accept) next.delete(id);
              else next.add(id);
              return next;
            })}
          />
        )}
        <div role="status" className="mb-2 min-h-4 text-xs text-muted-foreground">
          {status}
          {run.state === "failed" && <span className="text-destructive">{run.message}</span>}
          {done && stale && <span className="text-warning">The draft changed, so this result can't be applied. Check it again.</span>}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {run.state === "running" ? (
            <Button ref={mainAction} variant="secondary" size="sm" onClick={() => { stop(); setRun({ state: "idle" }); }}>Cancel</Button>
          ) : usable ? (
            <>
              <Button ref={mainAction} variant="accent" size="sm" disabled={noneAccepted} onClick={applySelected} data-testid="ai-editor-apply">
                {changes && accepted.size < changes.list.length ? "Apply selected" : "Apply"}
              </Button>
              {changes && changes.list.length > 1 && (
                <Button variant="secondary" size="sm" onClick={() => onApply(allText)} data-testid="ai-editor-accept-all">Accept all</Button>
              )}
              <Button variant="secondary" size="sm" disabled={!canSend || noneAccepted} onClick={() => onApplyAndSend(chosenText)} data-testid="ai-editor-apply-send">Apply &amp; send</Button>
            </>
          ) : (
            <Button ref={mainAction} variant="accent" size="sm" disabled={!scope.source.trim()} onClick={() => void start()} data-testid="ai-editor-run">
              {run.state === "failed" ? "Retry" : stale ? "Check again" : ACTION[mode]}
            </Button>
          )}
          {done && (
            <Button
              variant="ghost"
              size="icon-sm"
              className="ml-auto"
              aria-label={copied ? "Copied" : "Copy result"}
              onClick={() => { void copyText(done.result).then(() => setCopied(true), () => setCopied(false)); }}
            >
              <Copy />
            </Button>
          )}
        </div>
        <p className="mt-2 text-2xs text-muted-foreground" data-testid="ai-editor-provider">
          {done ? `Checked with ${done.model}` : aiEditorModelLabel(model)} · your draft is sent to {aiEditorProvider(model)}
        </p>
      </PopoverContent>
    </Popover>
  );
}
