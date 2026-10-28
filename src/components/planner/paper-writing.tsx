"use client";
import { useId, useLayoutEffect, useRef, type TextareaHTMLAttributes } from "react";

function selectionOffsets(node: HTMLElement) {
  const selection = window.getSelection();
  if (!selection?.anchorNode || !selection.focusNode || !node.contains(selection.anchorNode) || !node.contains(selection.focusNode)) return null;
  function offset(target: Node, at: number) { const range = document.createRange(); range.selectNodeContents(node); range.setEnd(target, at); return range.toString().length; }
  return { anchor: offset(selection.anchorNode, selection.anchorOffset), focus: offset(selection.focusNode, selection.focusOffset) };
}
function restoreOffsets(node: HTMLElement, offsets: { anchor: number; focus: number } | null) {
  if (!offsets) return;
  const text = node.firstChild || node.appendChild(document.createTextNode("")), length = text.textContent?.length || 0;
  window.getSelection()?.setBaseAndExtent(text, Math.min(length, offsets.anchor), text, Math.min(length, offsets.focus));
}
export type PaperSelection = { target: string; anchor: number; focus: number };
export function capturePaperSelection(): PaperSelection | null {
  const selection=window.getSelection(),element=selection?.anchorNode?.parentElement?.closest<HTMLElement>('.planner-paper-writing');
  const offsets=element&&selectionOffsets(element),target=element?.dataset.pageAnchor;
  return offsets&&target?{target,...offsets}:null;
}
export function restorePaperSelection(saved: PaperSelection | null, scope: Element) {
  if(!saved)return;const node=scope.querySelector<HTMLElement>(`[data-page-anchor="${CSS.escape(saved.target)}"]`);if(!node)return;
  const position=(offset:number):[Node,number]=>{const walker=document.createTreeWalker(node,NodeFilter.SHOW_TEXT);let text=walker.nextNode(),last:Node=node;while(text){const length=text.textContent?.length||0;if(offset<=length)return[text,offset];offset-=length;last=text;text=walker.nextNode();}return[last,last.textContent?.length||0];};
  const [anchor,anchorOffset]=position(saved.anchor),[focus,focusOffset]=position(saved.focus);node.focus({preventScroll:true});window.getSelection()?.setBaseAndExtent(anchor,anchorOffset,focus,focusOffset);
}

/** A single plaintext DOM node can fragment across native paper columns. No HTML is stored. */
export function PaperWriting({ value, onChange, maxLength, disabled, placeholder, className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const node = useRef<HTMLDivElement>(null), composing = useRef(false), id = useId();
  const text = String(value ?? "");
  useLayoutEffect(() => {
    if (node.current && !composing.current && node.current.innerText.replace(/\r/g, "") !== text) {
      const offsets = document.activeElement === node.current ? selectionOffsets(node.current) : null;
      node.current.textContent = text; restoreOffsets(node.current, offsets);
    }
  }, [text]);
  function publish() {
    const el = node.current; if (!el) return;
    let next = el.innerText.replace(/\r/g, "");
    if (!composing.current && maxLength && next.length > maxLength) { const offsets=selectionOffsets(el); next = next.slice(0, maxLength); el.textContent = next; restoreOffsets(el,offsets); }
    onChange?.({ target: { value: next }, currentTarget: { value: next } } as React.ChangeEvent<HTMLTextAreaElement>);
  }
  // Textarea-only attributes intentionally never reach contenteditable.
  const { rows, cols, wrap, readOnly, onKeyDown, onFocus, onBlur, ...rest } = props;
  void [rows, cols, wrap];
  return <div {...rest as React.HTMLAttributes<HTMLDivElement>} ref={node} data-page-anchor={props.id || `writing-${id}`} data-placeholder={placeholder} className={`planner-paper-writing ${className || ""}`} contentEditable={disabled || readOnly ? false : "plaintext-only"} suppressContentEditableWarning role="textbox" aria-multiline="true" aria-disabled={disabled} aria-readonly={readOnly} tabIndex={disabled ? -1 : 0}
    onFocus={onFocus as unknown as React.FocusEventHandler<HTMLDivElement>} onBlur={onBlur as unknown as React.FocusEventHandler<HTMLDivElement>} onKeyDown={onKeyDown as unknown as React.KeyboardEventHandler<HTMLDivElement>}
    onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; publish(); }} onInput={publish}
    onPaste={e => { e.preventDefault(); document.execCommand("insertText", false, e.clipboardData.getData("text/plain")); publish(); }}
    onDrop={e => {e.preventDefault();e.currentTarget.focus({preventScroll:true});const range=document.caretRangeFromPoint(e.clientX,e.clientY);if(range&&e.currentTarget.contains(range.startContainer)){const selection=window.getSelection();selection?.removeAllRanges();selection?.addRange(range);}document.execCommand('insertText',false,e.dataTransfer.getData('text/plain'));publish();}} />;
}
